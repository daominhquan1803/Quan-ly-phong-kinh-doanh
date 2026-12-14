/** Họp tuần (kế hoạch 2026-12-14): luật gắn nhãn đơn và tỉ lệ chuyển bước, thuần hàm. */
import { LOST_REASONS, type LostReason } from "./new-customer";

const DAY = 86_400_000;

export interface ReviewQuote {
  status: "WON" | "NEGOTIATING" | "LOST" | "NOT_QUOTED";
  statusRaw: string | null;
  requestedAt: Date | null;
  quotedL1At: Date | null;
  quotedL2At: Date | null;
  quotedL3At: Date | null;
  completedAt: Date | null;
  stageSince: Date | null;
  sourceUpdatedAt: Date | null;
  nextAction: string | null;
  nextActionAt: Date | null;
  followUpAt: Date | null;
  lostReason: string | null;
  lostNote: string | null;
  lostReasonApp: string | null;
  lostNoteApp: string | null;
}

export const STAGE_LABEL: Record<string, string> = {
  CHO_BAO_GIA: "Chờ tiếp nhận",
  DANG_TINH_GIA: "Đang tính giá",
  CHO_BO_SUNG_THONG_TIN: "Chờ NVKD bổ sung",
  BAO_GIA_MOT_PHAN: "Báo giá một phần",
  DA_CO_GIA_L1: "Đã có giá L1",
  KHACH_PHAN_HOI: "Khách phản hồi",
  DA_CO_GIA_L2: "Đã có giá L2",
  DA_CO_GIA_L3: "Đã có giá L3",
  DA_CHOT_PO: "Đã chốt PO",
  DA_HUY: "Không chốt được",
};

export const FLAG_LABEL = {
  OVERDUE: "Quá hẹn",
  STUCK_PRICE: "Kẹt: chờ giá",
  STUCK_INFO: "Kẹt: chờ bổ sung",
  STUCK_CUSTOMER: "Kẹt: chờ khách",
  SILENT: "Im 7 ngày",
  NO_NEXT: "Thiếu hẹn",
  LOST_NO_REASON: "Thua thiếu lý do",
} as const;
export type Flag = keyof typeof FLAG_LABEL;

/** Trạng thái app báo giá -> [nhãn kẹt, quá bao nhiêu ngày thì kẹt]. */
const STUCK_RULES: Record<string, [Flag, number]> = {
  CHO_BAO_GIA: ["STUCK_PRICE", 3],
  DANG_TINH_GIA: ["STUCK_PRICE", 3],
  BAO_GIA_MOT_PHAN: ["STUCK_PRICE", 3],
  KHACH_PHAN_HOI: ["STUCK_PRICE", 3],
  CHO_BO_SUNG_THONG_TIN: ["STUCK_INFO", 2],
  DA_CO_GIA_L1: ["STUCK_CUSTOMER", 14],
  DA_CO_GIA_L2: ["STUCK_CUSTOMER", 14],
  DA_CO_GIA_L3: ["STUCK_CUSTOMER", 14],
};

// Mã lý do của app báo giá (kể cả mã cũ) -> danh sách chung. Không có trong bảng = OTHER.
const APP_REASONS: Record<string, LostReason> = {
  GIA_CAO: "PRICE",
  KHACH_CHE_DAT: "PRICE",
  DOI_THU_RE_HON: "COMPETITOR_CHEAPER",
  KHONG_KIP_TIEN_DO: "LEAD_TIME",
  KHACH_KHONG_PHAN_HOI: "NO_RESPONSE",
  CHON_NCC_KHAC: "HAS_SUPPLIER",
  KHACH_DOI_MAU: "SPEC_CHANGED",
};

/** Lý do chọn trong CRM thắng, không có thì quy đổi từ app báo giá. */
export function effectiveReason(q: Pick<ReviewQuote, "lostReason" | "lostReasonApp">): LostReason {
  if (q.lostReason && q.lostReason in LOST_REASONS) return q.lostReason as LostReason;
  return APP_REASONS[q.lostReasonApp ?? ""] ?? "OTHER";
}

export const isOpen = (q: Pick<ReviewQuote, "status">) => q.status !== "WON" && q.status !== "LOST";

/** 00:00 giờ VN của ngày chứa `now`. */
export const vnDayStart = (now: Date) => new Date(Math.floor((now.getTime() + 7 * 3600_000) / DAY) * DAY - 7 * 3600_000);

export function flagsOf(q: ReviewQuote, now: Date): Flag[] {
  if (!isOpen(q)) {
    if (q.status !== "LOST" || effectiveReason(q) !== "OTHER") return [];
    const note = q.lostReason ? q.lostNote : q.lostNoteApp;
    return note?.trim() ? [] : ["LOST_NO_REASON"];
  }
  const flags: Flag[] = [];
  const olderThan = (d: Date | null, days: number) => d != null && now.getTime() - d.getTime() > days * DAY;
  if (q.nextActionAt && q.nextActionAt < vnDayStart(now)) flags.push("OVERDUE");
  const rule = STUCK_RULES[q.statusRaw ?? ""];
  if (rule && olderThan(q.stageSince, rule[1])) flags.push(rule[0]);
  const touched = Math.max(q.sourceUpdatedAt?.getTime() ?? 0, q.followUpAt?.getTime() ?? 0);
  if (touched && now.getTime() - touched > 7 * DAY) flags.push("SILENT");
  if (!q.nextAction || !q.followUpAt || (q.stageSince && q.stageSince > q.followUpAt)) flags.push("NO_NEXT");
  return flags;
}

export interface FunnelRow {
  total: number;
  quoted: number;
  round2: number;
  round3: number;
  won: number;
  lost: number;
  open: number;
  daysToQuote: number | null; // trung bình từ lúc yêu cầu tới giá L1
  daysToWin: number | null; // trung bình từ giá L1 tới chốt PO
}

const avgDays = (spans: number[]) => (spans.length ? Math.round((spans.reduce((s, x) => s + x, 0) / spans.length / DAY) * 10) / 10 : null);

export function funnelOf(quotes: ReviewQuote[]): FunnelRow {
  const toQuote: number[] = [];
  const toWin: number[] = [];
  for (const q of quotes) {
    if (q.quotedL1At && q.requestedAt) toQuote.push(q.quotedL1At.getTime() - q.requestedAt.getTime());
    if (q.status === "WON" && q.quotedL1At && q.completedAt) toWin.push(q.completedAt.getTime() - q.quotedL1At.getTime());
  }
  return {
    total: quotes.length,
    quoted: quotes.filter((q) => q.quotedL1At).length,
    round2: quotes.filter((q) => q.quotedL2At).length,
    round3: quotes.filter((q) => q.quotedL3At).length,
    won: quotes.filter((q) => q.status === "WON").length,
    lost: quotes.filter((q) => q.status === "LOST").length,
    open: quotes.filter(isOpen).length,
    daysToQuote: avgDays(toQuote),
    daysToWin: avgDays(toWin),
  };
}
