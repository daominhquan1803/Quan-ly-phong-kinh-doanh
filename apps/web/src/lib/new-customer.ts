/** Khách hàng mới (spec 2026-12-08): luật thuần, dùng chung cho API và giao diện. */
import { normalizeVN } from "./text-normalize";

export const WINDOW_DAYS = 60;
export const DAY = 86_400_000;
export const dueFrom = (contactedAt: Date) => new Date(contactedAt.getTime() + WINDOW_DAYS * DAY);
export const nameKeyOf = (name: string) => normalizeVN(name).trim().replace(/\s+/g, " ");
/** Tên riêng của công ty: bỏ "Công ty/Cty", loại hình, "Việt Nam", dấu câu. Chỉ dùng để so bằng nhau, không so "chứa". */
export const companyKey = (name: string) =>
  nameKeyOf(name)
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(cong ty|cty|trach nhiem huu han|tnhh|co phan|cp|mot thanh vien|mtv|viet nam|vietnam)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim() || nameKeyOf(name);

export const LOST_REASONS = {
  PRICE: "Giá",
  QUALITY: "Chất lượng/mẫu không đạt",
  LEAD_TIME: "Thời gian giao",
  PAYMENT: "Điều kiện thanh toán",
  HAS_SUPPLIER: "Đã có nhà cung cấp",
  CANNOT_MAKE: "Mình không làm được",
  PROJECT_STOPPED: "Khách dừng dự án",
  NO_RESPONSE: "Khách không phản hồi",
  NO_NEED: "Chưa có nhu cầu",
  NOT_TARGET: "Không đúng đối tượng",
  // 3 mã thêm cho báo giá (kế hoạch 2026-12-14) — dùng chung 1 danh sách lý do thua.
  COMPETITOR_CHEAPER: "Đối thủ rẻ hơn",
  SPEC_CHANGED: "Khách đổi mẫu",
  OTHER: "Khác",
} as const;
export type LostReason = keyof typeof LOST_REASONS;

export const STATUS_LABEL: Record<string, string> = {
  CONTACTED: "Đã liên hệ được",
  CARING: "Đang chăm sóc",
  WAITING: "Chờ phản hồi",
  CLOSE_REQUESTED: "Chờ duyệt đóng",
  WON: "Có đơn",
  LOST: "Không ra đơn",
};

export interface OrderLite {
  id: string;
  orderCode: string;
  customerName: string;
  orderDate: Date;
  totalValue: number;
  status: string;
}

/** Đơn thật đầu tiên từ ngày liên hệ (đơn mẫu có giá trị 0). Đơn gắn tay được ưu tiên. */
export function matchFirstOrder(c: { nameKey: string; contactedAt: Date; orderId: string | null }, orders: OrderLite[]): OrderLite | null {
  if (c.orderId) return orders.find((o) => o.id === c.orderId) ?? null;
  const from = c.contactedAt.getTime() - DAY / 2; // lệch múi giờ giữa ngày ghi và ngày đơn
  return (
    orders
      .filter((o) => o.status !== "CANCELLED" && o.totalValue > 0 && o.orderDate.getTime() >= from)
      // ponytail: khớp theo tên; tên ngắn phải trùng hẳn. Sai/sót thì quản trị gắn đơn tay.
      .filter((o) => companyKey(o.customerName) === companyKey(c.nameKey) || (c.nameKey.length >= 5 && nameKeyOf(o.customerName).includes(c.nameKey)))
      .sort((a, b) => a.orderDate.getTime() - b.orderDate.getTime())[0] ?? null
  );
}

export function viewOf(c: { stage: string; contactedAt: Date; dueAt: Date }, order: OrderLite | null, now = new Date()) {
  return {
    status: order ? "WON" : c.stage,
    late: !!order && order.orderDate > dueFrom(c.contactedAt),
    overdue: !order && c.stage !== "LOST" && now > c.dueAt,
    days: Math.max(0, Math.floor(((order?.orderDate ?? now).getTime() - c.contactedAt.getTime()) / DAY)),
  };
}

export function cohortStats(rows: { contactedAt: Date; status: string; late: boolean }[], now = new Date()) {
  const total = rows.length;
  const won = rows.filter((r) => r.status === "WON" && !r.late).length;
  const lateWon = rows.filter((r) => r.status === "WON" && r.late).length;
  const lost = rows.filter((r) => r.status === "LOST").length;
  return { total, won, lateWon, lost, open: total - won - lateWon - lost, provisional: rows.some((r) => dueFrom(r.contactedAt) > now) };
}

/** Mẫu dưới 5 chỉ hiện số. */
export const ratioText = (n: number, total: number) => (total >= 5 ? `${Math.round((n / total) * 100)}% (${n}/${total})` : `${n}/${total}`);

/** Lý do "không phản hồi" cần ít nhất 3 lần trao đổi, mỗi lần cách nhau từ 5 ngày. */
export function enoughAttempts(dates: Date[]): boolean {
  let count = 0;
  let last = -Infinity;
  for (const t of dates.map((d) => d.getTime()).sort((a, b) => a - b)) {
    if (t - last >= 5 * DAY) {
      count++;
      last = t;
    }
  }
  return count >= 3;
}
