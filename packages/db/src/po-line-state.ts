/**
 * Đơn tồn và huỷ hàng theo DÒNG PO (anh Quân duyệt 01/12/2026).
 * - Đơn tồn: giao dần theo lịch khách, không tính trễ (trừ đợt khách đã hẹn ngày và số lượng).
 * - Huỷ: huỷ phần CHƯA giao, không xoá dữ liệu, khôi phục được. Phần đã giao giữ nguyên.
 */
import { prisma } from "./index";
import { recomputeLineDeliveryFields } from "./po-delivery-sync";

export const CANCEL_REASONS = {
  KHACH_KHONG_LAY: "Khách không lấy",
  LEN_PHIEN_BAN: "Lên phiên bản",
  GIAO_TRE: "Mình giao trễ nên khách huỷ",
  KHAC: "Khác",
} as const;
export const CANCEL_SOURCES = { PKD: "PKD huỷ", KHO: "Kho báo huỷ" } as const;
export const STOCK_STATUSES = {
  KHONG_CO: "Không có hàng dư",
  TRONG_KHO: "Còn trong kho",
  DA_TIEU_HUY: "Đã tiêu huỷ",
  DA_BAN_LAI: "Đã bán lại",
} as const;

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface LineStateActor {
  userId: string;
  name: string;
}

/** `next` = đợt khách đã hẹn lấy (chỉ đợt này mới tính trễ). Số của dòng bỏ trống = toàn bộ phần còn lại. */
export async function setLineStock(
  lineIds: string[],
  stock: boolean,
  actor: LineStateActor,
  note: string | null = null,
  next: { date: Date; qty: Record<string, number | undefined> } | null = null
): Promise<number> {
  const lines = await prisma.poTrackingLine.findMany({
    where: { id: { in: lineIds } },
    select: { id: true, statusRaw: true, totalDeliveredQty: true, remainingQty: true },
  });
  let count = 0;
  for (const l of lines) {
    if (stock && l.statusRaw === "Kết thúc") continue;
    const nextQty = stock && next ? (next.qty[l.id] ?? Number(l.remainingQty ?? 0)) : 0;
    const hasNext = nextQty > 0;
    await prisma.poTrackingLine.update({
      where: { id: l.id },
      data: {
        isStock: stock,
        stockByName: stock ? actor.name : null,
        stockAt: stock ? new Date() : null,
        stockNote: stock ? note : null,
        stockNextDate: hasNext ? next!.date : null,
        stockNextQty: hasNext ? nextQty : null,
        stockNextBaseQty: hasNext ? Number(l.totalDeliveredQty ?? 0) : null,
      },
    });
    count++;
  }
  return count;
}

/** Cộng lại số huỷ còn hiệu lực rồi tính lại số còn nợ của dòng. */
async function syncCancelled(lineId: string): Promise<void> {
  const active = await prisma.poLineCancellation.findMany({ where: { lineId, revokedAt: null }, select: { qty: true, value: true, reason: true } });
  await prisma.poTrackingLine.update({
    where: { id: lineId },
    data: {
      cancelledQty: round2(active.reduce((s, c) => s + Number(c.qty), 0)),
      cancelledValue: round2(active.reduce((s, c) => s + Number(c.value), 0)),
      cancelledForLate: active.some((c) => c.reason === "GIAO_TRE"),
    },
  });
  await recomputeLineDeliveryFields(lineId);
}

export interface CancelInput {
  reason: keyof typeof CANCEL_REASONS;
  source: keyof typeof CANCEL_SOURCES;
  note: string | null;
}

/** Huỷ phần chưa giao. `qty` bỏ trống = huỷ hết phần còn lại. Trả về lỗi theo từng dòng không huỷ được. */
export async function cancelPoLines(items: { lineId: string; qty?: number }[], input: CancelInput, actor: LineStateActor) {
  let count = 0;
  const errors: string[] = [];
  for (const item of items) {
    const line = await prisma.poTrackingLine.findUnique({
      where: { id: item.lineId },
      select: { id: true, itemCode: true, statusRaw: true, remainingQty: true, remainingValue: true, cancelledQty: true, cancelledValue: true },
    });
    if (!line) continue;
    const label = line.itemCode ?? line.id;
    if (line.statusRaw === "Kết thúc") {
      errors.push(`${label}: dòng đã đóng, không còn phần chưa giao`);
      continue;
    }
    const leftQty = line.remainingQty == null ? null : Number(line.remainingQty);
    const leftValue = Number(line.remainingValue ?? 0);
    const qty = leftQty == null ? 0 : (item.qty ?? leftQty);
    if (leftQty != null && !(qty > 0 && qty <= leftQty)) {
      errors.push(`${label}: số huỷ phải lớn hơn 0 và không quá ${leftQty}`);
      continue;
    }
    const value = leftQty == null || qty === leftQty ? leftValue : round2((leftValue * qty) / leftQty);
    // Chỉ ghi khi số huỷ chưa bị ai đổi từ lúc đọc (chống bấm hai lần huỷ trùng).
    const done = await prisma.$transaction(async (tx) => {
      const claimed = await tx.poTrackingLine.updateMany({
        where: { id: line.id, cancelledQty: line.cancelledQty, cancelledValue: line.cancelledValue },
        data: { cancelledQty: round2(Number(line.cancelledQty) + qty), cancelledValue: round2(Number(line.cancelledValue) + value) },
      });
      if (!claimed.count) return false;
      await tx.poLineCancellation.create({
        data: { lineId: line.id, qty, value, reason: input.reason, source: input.source, note: input.note, createdById: actor.userId, createdByName: actor.name },
      });
      return true;
    });
    if (!done) {
      errors.push(`${label}: dòng vừa được người khác cập nhật, tải lại rồi thử lại`);
      continue;
    }
    await syncCancelled(line.id);
    count++;
  }
  return { count, errors };
}

/** Khôi phục 1 lần huỷ: giữ bản ghi lịch sử, chỉ đánh dấu đã khôi phục. */
export async function restoreCancellation(id: string, actor: LineStateActor): Promise<boolean> {
  const row = await prisma.poLineCancellation.findUnique({ where: { id }, select: { lineId: true, revokedAt: true } });
  if (!row || row.revokedAt) return false;
  await prisma.poLineCancellation.update({ where: { id }, data: { revokedAt: new Date(), revokedByName: actor.name } });
  await syncCancelled(row.lineId);
  return true;
}

/** Trình nhập PO ghi đè số còn nợ theo file/AMIS: tính lại các dòng có phần huỷ. */
export async function reapplyCancellations(): Promise<void> {
  const lines = await prisma.poTrackingLine.findMany({
    where: { OR: [{ cancelledQty: { gt: 0 } }, { cancelledValue: { gt: 0 } }] },
    select: { id: true },
  });
  for (const l of lines) await recomputeLineDeliveryFields(l.id);
}
