// Duyệt ngày hẹn thu (anh Quân chốt 26/12/2026): hẹn sang tháng SAU tháng đến hạn phải được quản trị hệ thống duyệt. Hoá đơn đã
// quá hạn mà hẹn ngay tháng này thì không cần; hẹn sớm hơn hạn không cần.
const ym = (d: Date) => d.getFullYear() * 12 + d.getMonth();

export function needsApproval(expected: Date, dueDate: Date | null, now = new Date()): boolean {
  return dueDate !== null && ym(expected) > Math.max(ym(dueDate), ym(now));
}

/** Ngày dùng cho kế hoạch thu trong lúc chờ duyệt (và khi không duyệt): hạn nợ; đã quá tháng đến hạn thì cuối tháng này. */
export function fallbackExpectedDate(dueDate: Date, now = new Date()): Date {
  return ym(dueDate) >= ym(now) ? dueDate : new Date(now.getFullYear(), now.getMonth() + 1, 0);
}
