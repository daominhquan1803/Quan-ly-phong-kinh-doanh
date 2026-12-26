import type { BuyingPatternChange, CustomerBuyingPattern, PrismaClient } from "@prisma/client";
import { normalizeCustomerCode } from "./customer-match";

/**
 * Luật đổi kiểu mua (anh Quân 26/12/2026): NVKD xin, ADMIN duyệt; quá ngày xem lại thì về REGULAR;
 * khách gắn vụ/dự án mà vẫn đi hàng đều thì vẫn vào danh sách chạm.
 */

/** Ngưỡng chốt chặn: có giao hàng trong từ N tháng trở lên trong 3 tháng gần nhất (tính cả tháng này). Đổi tại đây. */
export const DELIVERY_GATE_MIN_MONTHS = 2;
const DELIVERY_GATE_WINDOW_MONTHS = 3;

export const REVIEW_DEFAULT_DAYS = 60;
export const REVIEW_MAX_DAYS = 180;
const DAY = 86_400_000;
const VN = 7 * 3_600_000;

const monthIndex = (at: number) => {
  const d = new Date(at + VN);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};

/** Ngày xem lại chọn dạng "YYYY-MM-DD" (hết ngày đó giờ VN). null = ngoài khoảng cho phép. */
export function parseReviewDate(input: string | undefined, now: Date = new Date()): Date | null {
  const todayEnd = Math.floor((now.getTime() + VN) / DAY) * DAY + DAY - 1 - VN;
  if (!input) return new Date(todayEnd + REVIEW_DEFAULT_DAYS * DAY);
  const at = Date.parse(`${input}T23:59:59.999+07:00`);
  if (Number.isNaN(at) || at < todayEnd || at > todayEnd + REVIEW_MAX_DAYS * DAY) return null;
  return new Date(at);
}

/** Số tháng (trong cửa sổ 3 tháng) có giao hàng. */
export function deliveryMonths(dates: number[], now: Date = new Date()): number {
  const current = monthIndex(now.getTime());
  const months = dates.map(monthIndex).filter((m) => m <= current && m > current - DELIVERY_GATE_WINDOW_MONTHS);
  return new Set(months).size;
}

/** Dòng đang có hiệu lực (mới nhất, bỏ yêu cầu chờ/từ chối). `rows` sắp mới nhất trước. */
export const effectiveChange = <T extends { status: string }>(rows: T[]): T | undefined =>
  rows.find((r) => r.status !== "PENDING" && r.status !== "REJECTED");

export const isExpired = (row: { reviewDate: Date | null } | undefined, now: Date = new Date()) =>
  !!row?.reviewDate && row.reviewDate.getTime() < now.getTime();

export interface ExemptCustomer {
  id: string;
  customerCode: string;
  customerName: string;
  salesEmployeeId: string | null;
  buyingPattern: CustomerBuyingPattern;
  seasonMonths: number[];
  /** dòng lịch sử đang có hiệu lực (null = gắn ngoài luồng duyệt) */
  change: BuyingPatternChange | null;
  expired: boolean;
  deliveryMonths: number;
  gated: boolean;
}

/** Khách đang gắn SEASONAL/PROJECT kèm trạng thái hạn xem lại và chốt chặn đi hàng. */
export async function loadExemptCustomers(db: PrismaClient, now: Date = new Date()): Promise<ExemptCustomer[]> {
  const customers = await db.customer.findMany({
    where: { buyingPattern: { not: "REGULAR" }, mergedIntoId: null, lockedAt: null },
    select: {
      id: true, customerCode: true, customerName: true, salesEmployeeId: true, buyingPattern: true, seasonMonths: true,
      patternChanges: { orderBy: { createdAt: "desc" } },
      mergedFrom: { select: { customerCode: true, customerName: true } },
    },
    orderBy: { customerName: "asc" },
  });
  if (customers.length === 0) return [];

  const byCode = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const c of customers) {
    for (const p of [c, ...c.mergedFrom]) {
      byCode.set(normalizeCustomerCode(p.customerCode), c.id);
      byName.set(p.customerName.trim().toLowerCase(), c.id);
    }
  }
  const orders = await db.order.findMany({
    where: { actualDeliveryDate: { gte: new Date(now.getTime() - 100 * DAY) }, status: { not: "CANCELLED" } },
    select: { customerCode: true, customerName: true, actualDeliveryDate: true },
  });
  const delivered = new Map<string, number[]>();
  for (const o of orders) {
    // Khớp theo mã; chỉ khớp theo tên khi đơn không khớp mã nào.
    const id = (o.customerCode && byCode.get(normalizeCustomerCode(o.customerCode))) || byName.get(o.customerName.trim().toLowerCase());
    if (!id || !o.actualDeliveryDate) continue;
    (delivered.get(id) ?? delivered.set(id, []).get(id)!).push(o.actualDeliveryDate.getTime());
  }

  return customers.map(({ patternChanges, mergedFrom: _merged, ...c }) => {
    const change = effectiveChange(patternChanges) ?? null;
    const months = deliveryMonths(delivered.get(c.id) ?? [], now);
    return { ...c, change, expired: isExpired(change ?? undefined, now), deliveryMonths: months, gated: months >= DELIVERY_GATE_MIN_MONTHS };
  });
}

/** Khách mang nhãn vụ/dự án nhưng vẫn phải vào danh sách chạm như khách REGULAR (hết hạn hoặc bị chốt chặn). */
export async function loadForcedTouchIds(db: PrismaClient, now: Date = new Date()): Promise<Set<string>> {
  return new Set((await loadExemptCustomers(db, now)).filter((c) => c.expired || c.gated).map((c) => c.id));
}

/** Trả khách quá ngày xem lại về REGULAR, ghi lịch sử. Chạy lại nhiều lần không sinh dòng trùng. */
export async function expireBuyingPatterns(db: PrismaClient, now: Date = new Date()): Promise<string[]> {
  const done: string[] = [];
  for (const c of await loadExemptCustomers(db, now)) {
    if (!c.expired || !c.change) continue;
    const changeId = c.change.id;
    await db.$transaction(async (tx) => {
      // Chỉ đổi nếu nhãn chưa bị ai đổi giữa chừng.
      const { count } = await tx.customer.updateMany({
        where: { id: c.id, buyingPattern: c.buyingPattern },
        data: { buyingPattern: "REGULAR", seasonMonths: [] },
      });
      if (!count) return;
      await tx.buyingPatternChange.create({
        data: {
          customerId: c.id, fromPattern: c.buyingPattern, toPattern: "REGULAR", status: "EXPIRED",
          reason: "Quá ngày xem lại, chưa được gia hạn", requestId: changeId,
        },
      });
      done.push(c.id);
    });
  }
  return done;
}
