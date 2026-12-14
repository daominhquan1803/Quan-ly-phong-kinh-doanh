/**
 * Quy đổi 1 báo giá của APP BÁO GIÁ (royalps, SQLite) sang dòng QuoteRequest của hệ thống này. Thuần hàm (không chạm DB)
 * để kiểm thử được; việc đọc file + ghi DB nằm ở baoGiaApp.ts.
 */

// Từ 10/10/2026 cả phòng nhập báo giá vào app báo giá; báo giá TRƯỚC ngày này vẫn lấy từ Google Sheet.
export const QUOTE_APP_CUTOFF = { year: 2026, month: 10, day: 10 };

/** 00:00 giờ Việt Nam của ngày cutoff, tính bằng mili giây epoch. */
export function cutoffMs(): number {
  const { year, month, day } = QUOTE_APP_CUTOFF;
  return Date.UTC(year, month - 1, day) - 7 * 3600_000;
}

/** Dòng Google Sheet (year/month/requestDay) có thuộc giai đoạn dùng app báo giá không (từ ngày cutoff trở đi). */
export function isOnOrAfterCutoff(year: number, month: number, requestDay: number | null): boolean {
  if (requestDay == null) return false;
  const { year: cy, month: cm, day: cd } = QUOTE_APP_CUTOFF;
  return Date.UTC(year, month - 1, requestDay) >= Date.UTC(cy, cm - 1, cd);
}

export type MappedQuoteStatus = "WON" | "NEGOTIATING" | "LOST" | "NOT_QUOTED";

// KHACH_KHONG_PHAN_HOI / CHON_NCC_KHAC: 2 lý do trượt anh Quân duyệt thêm ngày 10/11/2026 (tách khỏi nhóm "Khác").
const LOST_RESULTS = new Set([
  "KHACH_CHE_DAT",
  "DOI_THU_RE_HON",
  "KHACH_DOI_MAU",
  "HUY_KHAC",
  "KHACH_KHONG_PHAN_HOI",
  "CHON_NCC_KHAC",
]);

/**
 * Thành tiền báo giá: Σ số lượng × đơn giá của các mặt hàng đã có giá. L2 dùng giá L2 nếu mặt hàng có, không thì giữ L1
 * (khách đàm phán lại một phần). null khi chưa mặt hàng nào có giá ở lần đó.
 */
export function quoteAmounts(items: AppQuoteItem[]): { amountL1: number | null; amountL2: number | null } {
  const priced = items.filter((i) => i.unitPriceL1 != null);
  const amountL1 = priced.length ? priced.reduce((s, i) => s + i.quantity * (i.unitPriceL1 as number), 0) : null;
  const hasL2 = items.some((i) => i.unitPriceL2 != null);
  const amountL2 = hasL2 ? items.reduce((s, i) => s + i.quantity * (i.unitPriceL2 ?? i.unitPriceL1 ?? 0), 0) : null;
  return { amountL1, amountL2 };
}

/**
 * 4 nhóm trạng thái hiển thị: chốt được giá / đang thương thảo / không bán được / chưa báo giá.
 * Ưu tiên: chốt PO -> huỷ/thua -> chưa báo giá -> còn lại là đang thương thảo (đã báo giá L1/L2, khách phản hồi, báo giá một phần).
 */
export function mapAppStatus(status: string, finalResult: string | null): MappedQuoteStatus {
  if (finalResult === "CHOT_PO" || status === "DA_CHOT_PO") return "WON";
  if (status === "DA_HUY" || (finalResult != null && LOST_RESULTS.has(finalResult))) return "LOST";
  if (status === "CHO_BAO_GIA" || status === "DANG_TINH_GIA" || status === "CHO_BO_SUNG_THONG_TIN") return "NOT_QUOTED";
  return "NEGOTIATING";
}

/** Ngày-tháng-năm theo GIỜ VIỆT NAM từ mili giây epoch (app báo giá lưu DateTime dạng số mili giây). */
export function vnDateParts(ms: number): { year: number; month: number; day: number } {
  const d = new Date(ms + 7 * 3600_000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export interface AppQuoteRow {
  code: string;
  status: string;
  finalResult: string | null;
  requestedAt: number;
  updatedAt: number;
  notes: string | null;
  deliveryAddress: string | null;
  potentialItems: string | null;
  customerName: string;
  customerType: string | null;
  customerIndustry: string | null;
  customerNationality: string | null;
  customerScale: string | null;
  customerAddress: string | null;
  salesUsername: string;
  pkhName: string | null;
  quotedL1At?: number | null;
  quotedL2At?: number | null;
  quotedL3At?: number | null;
  completedAt?: number | null;
  lostReasonCategory?: string | null;
  lostReason?: string | null;
}

export interface AppHistoryRow {
  id: string;
  code: string;
  action: string;
  actorName: string;
  createdAt: number;
}

// Hành động trong QuoteHistory làm đơn đổi bước (app báo giá không lưu từ/sang trạng thái).
const STAGE_ACTIONS = new Set([
  "TAO_DON", "TIEP_NHAN", "BAO_GIA_L1", "BAO_GIA_TRUONG_PHONG", "DUYET_GIA", "YEU_CAU_TINH_LAI", "HOI_THEM_THONG_TIN",
  "BO_SUNG_THONG_TIN", "PHAN_HOI_L1", "PHAN_HOI_L2", "CAP_NHAT_HOI_GIA_DA_BAO", "BAO_GIA_L2", "BAO_GIA_L3", "CHOT_PO",
  "HUY_DON", "MO_LAI_DON",
]);

/** Thời điểm vào bước hiện tại = hành động đổi bước mới nhất; chưa có lịch sử thì lấy ngày tạo. */
export function stageSinceOf(row: AppQuoteRow, history: AppHistoryRow[]): Date {
  return new Date(history.reduce((max, h) => (STAGE_ACTIONS.has(h.action) && h.createdAt > max ? h.createdAt : max), row.requestedAt));
}

const date = (ms: number | null | undefined): Date | null => (ms == null ? null : new Date(ms));

export interface AppQuoteItem {
  itemName: string;
  quantity: number;
  unit: string;
  unitPriceL1: number | null;
  unitPriceL2: number | null;
  feedbackL1: string | null;
  feedbackL2: string | null;
}

const clip = (s: string | null | undefined, max = 500): string | null => {
  const t = (s ?? "").trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const num = (n: number): string => new Intl.NumberFormat("vi-VN").format(n);
const join = (parts: (string | null)[], sep = "; "): string | null => clip(parts.filter(Boolean).join(sep));

/**
 * `assigneeCodeFor(username)` trả mã "Phụ trách" chuẩn của hệ thống (User.quoteAssigneeCode, vd "TAN.DV") để điểm
 * "Số báo giá mới" của Kế hoạch tuần khớp đúng nhân viên; không khớp ai thì dùng tên đăng nhập viết hoa.
 */
export function mapAppQuote(
  row: AppQuoteRow,
  items: AppQuoteItem[],
  assigneeCodeFor: (username: string) => string,
  history: AppHistoryRow[] = []
) {
  const at = vnDateParts(row.requestedAt);
  const units = Array.from(new Set(items.map((i) => i.unit).filter(Boolean)));
  return {
    sourceApp: "BAOGIA_APP" as const,
    sourceCode: row.code,
    sourceUpdatedAt: new Date(row.updatedAt),
    requestedAt: new Date(row.requestedAt),
    quotedL1At: date(row.quotedL1At),
    quotedL2At: date(row.quotedL2At),
    quotedL3At: date(row.quotedL3At),
    completedAt: date(row.completedAt),
    stageSince: stageSinceOf(row, history),
    lostReasonApp: row.lostReasonCategory ?? null,
    lostNoteApp: clip(row.lostReason, 1000),
    statusRaw: row.status,
    finalResult: row.finalResult,
    status: mapAppStatus(row.status, row.finalResult),
    year: at.year,
    month: at.month,
    requestDay: at.day,
    assigneeRaw: assigneeCodeFor(row.salesUsername),
    customerName: row.customerName,
    customerField: clip(row.customerIndustry),
    customerType: clip(row.customerType),
    companyNationality: clip(row.customerNationality),
    scale: clip(row.customerScale),
    productInterest: join(items.map((i) => clip(i.itemName, 120))),
    quantity: join(items.map((i) => num(i.quantity)), " / "),
    unit: units.length ? clip(units.join(" / "), 60) : null,
    potentialItems: clip(row.potentialItems),
    deliveryAddress: clip(row.deliveryAddress ?? row.customerAddress),
    pricingStaff: clip(row.pkhName, 120),
    quoteL1: join(items.filter((i) => i.unitPriceL1 != null).map((i) => `${clip(i.itemName, 60)}: ${num(i.unitPriceL1 as number)}`)),
    feedbackL1: join(items.map((i) => clip(i.feedbackL1, 120))),
    quoteL2: join(items.filter((i) => i.unitPriceL2 != null).map((i) => `${clip(i.itemName, 60)}: ${num(i.unitPriceL2 as number)}`)),
    feedbackL2: join(items.map((i) => clip(i.feedbackL2, 120))),
    note: clip(row.notes, 1000),
    ...quoteAmounts(items),
    sourceColorHex: null,
    sourceSheetName: "App báo giá",
    sourceRowNumber: 0,
  };
}
