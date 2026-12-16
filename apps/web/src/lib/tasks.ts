// Giao việc: logic thuần, dùng được cả ở trình duyệt lẫn máy chủ.
// Thiết kế: docs/superpowers/specs/2026-12-14-giao-viec-design.md

export type TaskStatus = "NEW" | "IN_PROGRESS" | "SUBMITTED" | "APPROVED" | "RETURNED" | "CANCELLED";
export type TaskType = "CARE" | "DEBT" | "QUOTE" | "QC" | "LEAD" | "OTHER";
export type TaskPriority = "NORMAL" | "HIGH" | "URGENT";
export type DateFlag = "OK" | "STALE" | "UNKNOWN";

export const STATUS_LABEL: Record<TaskStatus, string> = {
  NEW: "Mới",
  IN_PROGRESS: "Đang làm",
  SUBMITTED: "Chờ duyệt",
  APPROVED: "Đã duyệt",
  RETURNED: "Trả lại",
  CANCELLED: "Đã hủy",
};
export const TYPE_LABEL: Record<TaskType, string> = {
  CARE: "Chạm khách",
  DEBT: "Thu nợ",
  QUOTE: "Báo giá",
  QC: "QC",
  LEAD: "Khách tiềm năng",
  OTHER: "Khác",
};
export const PRIORITY_LABEL: Record<TaskPriority, string> = { NORMAL: "Thường", HIGH: "Cao", URGENT: "Gấp" };
export const FLAG_LABEL: Record<DateFlag, string> = { OK: "Ảnh đúng ngày", STALE: "Nghi ảnh cũ", UNKNOWN: "Không rõ ngày chụp" };
export const UNKNOWN_DATE_REASON = "Ảnh không rõ ngày chụp";

export const MAX_TASK_FILES = 5;
export const MAX_TASK_FILE_BYTES = 5 * 1024 * 1024;

const OPEN: TaskStatus[] = ["NEW", "IN_PROGRESS", "RETURNED"];
export const isOpen = (s: TaskStatus) => OPEN.includes(s);

export function isOverdue(t: { status: TaskStatus; dueAt: string | Date }, now: Date = new Date()): boolean {
  return isOpen(t.status) && new Date(t.dueAt).getTime() < now.getTime();
}

export type TaskAction = "start" | "submit" | "approve" | "return" | "cancel" | "edit";

const FROM: Record<TaskAction, TaskStatus[]> = {
  start: ["NEW"],
  submit: OPEN,
  approve: ["SUBMITTED"],
  return: ["SUBMITTED"],
  cancel: ["NEW", "IN_PROGRESS", "SUBMITTED", "RETURNED"],
  edit: ["NEW", "IN_PROGRESS", "SUBMITTED", "RETURNED"],
};

/** Trạng thái được phép thực hiện hành động. */
export const allowedFrom = (a: TaskAction) => FROM[a];
export const canDo = (a: TaskAction, s: TaskStatus) => FROM[a].includes(s);

/** Ngày theo lịch Việt Nam, "YYYY-MM-DD". */
export function vnDay(d: Date = new Date()): string {
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

/** Ảnh cách ngày báo hơn 1 ngày (cả hai phía) = nghi ảnh cũ; không đọc được ngày = không rõ. */
export function photoDateFlag(takenDate: string | null, reportDay: string): DateFlag {
  if (!takenDate) return "UNKNOWN";
  const diff = Math.abs(Date.parse(reportDay) - Date.parse(takenDate)) / 86_400_000;
  if (Number.isNaN(diff)) return "UNKNOWN";
  return diff > 1 ? "STALE" : "OK";
}

const toDay = (y: string, m: string, d: string): string | null => {
  const s = `${y}-${m}-${d}`;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s ? s : null;
};

/**
 * Ngày chụp lấy từ đầu file ảnh GỐC (EXIF ghi ngày dạng ASCII "YYYY:MM:DD HH:MM:SS"), không có thì lấy từ tên file
 * (Screenshot_20261214-..., IMG_2026-12-14...). Lấy ngày sớm nhất trong EXIF (ngày chụp, không phải ngày sửa).
 */
// ponytail: dò chuỗi ngày thay vì đọc cấu trúc EXIF; cần toạ độ/thiết bị thì đổi sang thư viện exifr.
export function takenDateFrom(header: Uint8Array, fileName: string): string | null {
  let text = "";
  for (let i = 0; i < header.length; i += 8192) text += String.fromCharCode(...header.subarray(i, i + 8192));
  const exif: string[] = [];
  for (const m of text.matchAll(/(20\d\d):([01]\d):([0-3]\d) [0-2]\d:[0-5]\d:[0-5]\d/g)) {
    const day = toDay(m[1], m[2], m[3]);
    if (day) exif.push(day);
  }
  if (exif.length) return exif.sort()[0];
  const n = fileName.match(/(?<!\d)(20\d\d)[-_.]?(0[1-9]|1[0-2])[-_.]?([0-2]\d|3[01])(?!\d)/);
  return n ? toDay(n[1], n[2], n[3]) : null;
}

export interface Evidence {
  result: string;
  fileCount: number;
  links: string[];
  amount: number | null;
}

/** Trả về câu báo lỗi, hoặc null nếu đủ điều kiện Báo xong. */
export function evidenceError(type: TaskType, e: Evidence): string | null {
  if (!e.result.trim()) return "Ghi kết quả đã làm";
  if (e.links.some((l) => !/^https?:\/\/\S+$/i.test(l))) return "Link phải bắt đầu bằng http:// hoặc https://";
  if (type === "DEBT" && (e.amount === null || e.amount < 0)) return "Việc thu nợ phải nhập số tiền thu được";
  const moneyProof = type === "DEBT" && (e.amount ?? 0) > 0;
  if (!e.fileCount && !e.links.length && !moneyProof) return "Cần ít nhất 1 bằng chứng (ảnh, file hoặc link)";
  return null;
}

/** Anh Quân chốt 14/12/2026: bản báo có ảnh không rõ ngày chụp thì không được duyệt. */
/** Việc Báo giá: anh kiểm tra trực tiếp trên app báo giá, ảnh không cần ngày chụp. */
export const needsPhotoDate = (type: TaskType) => type !== "QUOTE";
export const hasUnknownPhoto =(files: { dateFlag: DateFlag | null }[]) => files.some((f) => f.dateFlag === "UNKNOWN");

export interface StatTask {
  assigneeId: string;
  status: TaskStatus;
  dueAt: Date;
  submittedAt: Date | null;
  submissions: number;
  returns: number;
}

export interface TaskStat {
  assigned: number;
  onTime: number;
  late: number;
  returned: number;
  onTimeBase: number;
  submittedTasks: number;
}

export const emptyStat = (): TaskStat => ({ assigned: 0, onTime: 0, late: 0, returned: 0, onTimeBase: 0, submittedTasks: 0 });

/** Cộng 1 việc (đã lọc theo kỳ của hạn) vào số liệu. Việc đã hủy không tính. */
export function addToStat(s: TaskStat, t: StatTask, now: Date = new Date()): TaskStat {
  if (t.status === "CANCELLED") return s;
  const inTime = !!t.submittedAt && t.submittedAt <= t.dueAt;
  const approved = t.status === "APPROVED";
  const passed = t.dueAt < now;
  s.assigned++;
  if (approved && inTime) s.onTime++;
  if (((approved || t.status === "SUBMITTED") && !inTime) || (isOpen(t.status) && passed)) s.late++;
  if ((approved || passed) && !(t.status === "SUBMITTED" && inTime)) s.onTimeBase++;
  if (t.submissions > 0) s.submittedTasks++;
  if (t.returns > 0) s.returned++;
  return s;
}

export const percent = (part: number, total: number): number | null => (total ? Math.round((part / total) * 100) : null);
