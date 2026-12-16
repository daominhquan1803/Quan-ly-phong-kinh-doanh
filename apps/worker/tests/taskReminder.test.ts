import { describe, expect, it } from "vitest";
import { reminderFor } from "../src/notifications/taskReminder";

// Giờ Việt Nam = UTC+7. 14/12/2026 là thứ Hai, 20/12/2026 là Chủ nhật.
const vn = (s: string) => new Date(`${s}+07:00`);
const task = (dueAt: string, p: { dueSoonSentAt?: Date; overdueSentOn?: string } = {}) => ({
  dueAt: vn(dueAt),
  dueSoonSentAt: p.dueSoonSentAt ?? null,
  overdueSentOn: p.overdueSentOn ?? null,
});

describe("nhắc Giao việc", () => {
  it("còn 24h: nhắc một lần", () => {
    expect(reminderFor(task("2026-12-15T09:00:00"), vn("2026-12-14T10:00:00"))).toBe("DUE_SOON");
    expect(reminderFor(task("2026-12-15T09:00:00", { dueSoonSentAt: vn("2026-12-14T09:00:00") }), vn("2026-12-14T10:00:00"))).toBeNull();
    expect(reminderFor(task("2026-12-17T09:00:00"), vn("2026-12-14T10:00:00"))).toBeNull();
  });

  it("quá hạn: nhắc ngay, rồi cách nhau 2 tiếng, không trùng", () => {
    const due = "2026-12-14T17:00:00";
    const sent = vn("2026-12-14T17:15:00").toISOString();
    expect(reminderFor(task(due), vn("2026-12-14T17:15:00"))).toBe("OVERDUE");
    expect(reminderFor(task(due, { overdueSentOn: sent }), vn("2026-12-14T17:30:00"))).toBeNull();
    expect(reminderFor(task(due, { overdueSentOn: sent }), vn("2026-12-14T19:00:00"))).toBeNull();
    expect(reminderFor(task(due, { overdueSentOn: sent }), vn("2026-12-14T19:15:00"))).toBe("OVERDUE");
    // Hết giờ nhắc (sau 20h) sang ngày sau: nhắc lại từ 7h.
    expect(reminderFor(task(due, { overdueSentOn: sent }), vn("2026-12-15T07:00:00"))).toBe("OVERDUE");
    // Giá trị cũ dạng ngày vẫn đọc được.
    expect(reminderFor(task(due, { overdueSentOn: "2026-12-14" }), vn("2026-12-15T08:00:00"))).toBe("OVERDUE");
  });

  it("không nhắc quá hạn Chủ nhật và ngoài 7h–20h", () => {
    expect(reminderFor(task("2026-12-19T17:00:00"), vn("2026-12-20T09:00:00"))).toBeNull();
    expect(reminderFor(task("2026-12-14T17:00:00"), vn("2026-12-14T21:00:00"))).toBeNull();
  });
});
