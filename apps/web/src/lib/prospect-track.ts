/**
 * Theo dõi tiếp cận khách tiềm năng (anh Quân 25/12/2026): 4 mốc 3/14/30/60 ngày làm việc kể từ ngày nhận.
 * Ngày làm việc = thứ 2 đến thứ 7, trừ ngày lễ và nghỉ Tết. Toàn bộ hàm ở đây thuần (chuỗi YYYY-MM-DD), không đụng DB.
 */

/** Khoảng nghỉ cả công ty (gồm đầu mút): Tết 2027 nghỉ 04/02–15/02 (anh Quân 25/12/2026). */
export const COMPANY_BREAKS: [string, string][] = [["2027-02-04", "2027-02-15"]];

/**
 * Ngày lễ khác. 2027-04-16 (Giỗ Tổ 10/3 âm) là [Ước đoán]: cần đối chiếu thông báo nghỉ lễ chính thức.
 * Thêm ngày mới vào đây khi có lịch nghỉ năm sau.
 */
export const HOLIDAYS: string[] = ["2027-01-01", "2027-04-16", "2027-04-30", "2027-05-01", "2027-09-02"];

export const MILESTONES = [
  { n: 1, days: 3, label: "Chạm khách lần đầu" },
  { n: 2, days: 14, label: "Có đầu mối mua hàng (hoặc lý do dừng rõ ràng)" },
  { n: 3, days: 30, label: "Chào hàng thực chất (báo giá, mẫu, hồ sơ năng lực, hẹn gặp có ngày)" },
  { n: 4, days: 60, label: "Có kết quả (báo giá còn hiệu lực kèm lịch hẹn, hoặc đơn thử)" },
] as const;

const DAY = 86_400_000;
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export function isWorkingDay(day: string, extraHolidays: string[] = []): boolean {
  if (new Date(ms(day)).getUTCDay() === 0) return false; // Chủ nhật
  if (HOLIDAYS.includes(day) || extraHolidays.includes(day)) return false;
  return !COMPANY_BREAKS.some(([a, b]) => day >= a && day <= b);
}

/** Cộng n ngày làm việc (n >= 0). Ngày nhận không tính; n = 0 trả về chính ngày đó. */
export function addWorkingDays(from: string, n: number, extra: string[] = []): string {
  let t = ms(from);
  let left = n;
  while (left > 0) {
    t += DAY;
    if (isWorkingDay(iso(t), extra)) left--;
  }
  return iso(t);
}

/** Số ngày làm việc từ `from` (không tính) đến `to` (có tính). Âm nếu to < from. */
export function workingDaysBetween(from: string, to: string, extra: string[] = []): number {
  if (to < from) return -workingDaysBetween(to, from, extra);
  let n = 0;
  for (let t = ms(from) + DAY; t <= ms(to); t += DAY) if (isWorkingDay(iso(t), extra)) n++;
  return n;
}

export interface TrackInput {
  receivedAt: string | null;
  today: string;
  done: [string | null, string | null, string | null, string | null];
  /** Gia hạn 1 lần: số ngày làm việc cộng thêm cho mọi mốc chưa đạt. */
  extendDays?: number | null;
  track?: string;
  waitUntil?: string | null;
}

export interface MilestoneState {
  n: number;
  label: string;
  dueAt: string | null;
  doneAt: string | null;
  /** DONE | OPEN | LATE (quá hạn chưa đạt) | LATE_DONE (đạt nhưng trễ) */
  state: "DONE" | "OPEN" | "LATE" | "LATE_DONE";
  daysLate: number;
}

export function evaluate(i: TrackInput, extra: string[] = []): { milestones: MilestoneState[]; current: number | null; worstLate: number; overdue: boolean } {
  const ext = i.extendDays && i.extendDays > 0 ? i.extendDays : 0;
  const milestones = MILESTONES.map((m, idx): MilestoneState => {
    const doneAt = i.done[idx];
    const dueAt = i.receivedAt ? addWorkingDays(i.receivedAt, m.days + (doneAt ? 0 : ext), extra) : null;
    if (!dueAt) return { n: m.n, label: m.label, dueAt, doneAt, state: doneAt ? "DONE" : "OPEN", daysLate: 0 };
    if (doneAt) {
      const late = Math.max(0, workingDaysBetween(dueAt, doneAt, extra));
      return { n: m.n, label: m.label, dueAt, doneAt, state: late ? "LATE_DONE" : "DONE", daysLate: late };
    }
    // "Chờ dự án" chưa đến ngày xem lại thì tạm không tính trễ.
    const paused = i.track === "WAITING_PROJECT" && !!i.waitUntil && i.today < i.waitUntil;
    const late = !paused && i.today > dueAt ? workingDaysBetween(dueAt, i.today, extra) : 0;
    return { n: m.n, label: m.label, dueAt, doneAt, state: late ? "LATE" : "OPEN", daysLate: late };
  });
  const cur = milestones.find((m) => !m.doneAt);
  return { milestones, current: cur ? cur.n : null, worstLate: Math.max(0, ...milestones.filter((m) => m.state === "LATE").map((m) => m.daysLate)), overdue: milestones.some((m) => m.state === "LATE") };
}

/** Bước mới đạt mốc nào: kết quả -> mốc cao nhất đạt được (mốc 1 luôn đạt khi có bước chạm). */
export function milestoneReached(r: { result: string; hasContactInfo: boolean; hasFutureDate: boolean }): number {
  switch (r.result) {
    case "NO_ANSWER": return 0;
    case "REACHED": return r.hasContactInfo ? 2 : 1;
    case "NOT_FIT": case "WAIT_PROJECT": return 2; // lý do dừng rõ ràng
    case "QUOTED": case "SAMPLE": return 3;
    case "MEETING_SET": return r.hasFutureDate ? 3 : 1;
    case "ORDER_TRIAL": return 4;
    default: return 1;
  }
}
