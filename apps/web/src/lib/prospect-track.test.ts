import { describe, expect, it } from "vitest";
import { addWorkingDays, evaluate, isWorkingDay, milestoneReached, workingDaysBetween } from "./prospect-track";

describe("ngày làm việc", () => {
  it("thứ 7 tính, Chủ nhật không", () => {
    expect(isWorkingDay("2026-12-26")).toBe(true); // thứ 7
    expect(isWorkingDay("2026-12-27")).toBe(false); // CN
  });
  it("25/12/2026 (thứ 6) + 3 ngày = 29/12 (thứ 7 tính, CN bỏ)", () => {
    expect(addWorkingDays("2026-12-25", 3)).toBe("2026-12-29");
  });
  it("25/12/2026 + 14 ngày làm việc = 12/01/2027", () => {
    expect(addWorkingDays("2026-12-25", 14)).toBe("2027-01-12");
  });
  it("bỏ qua nghỉ Tết 04/02–15/02/2027", () => {
    expect(addWorkingDays("2027-02-03", 1)).toBe("2027-02-16");
  });
  it("đếm ngược khớp với cộng", () => {
    expect(workingDaysBetween("2026-12-25", "2027-01-12")).toBe(14);
    expect(workingDaysBetween("2027-01-12", "2026-12-25")).toBe(-14);
  });
});

describe("evaluate", () => {
  const base = { receivedAt: "2026-12-25", done: [null, null, null, null] as [null, null, null, null] };
  it("chưa đến hạn mốc 1", () => {
    const r = evaluate({ ...base, today: "2026-12-29" });
    expect(r.overdue).toBe(false);
    expect(r.current).toBe(1);
  });
  it("quá hạn mốc 1", () => {
    const r = evaluate({ ...base, today: "2026-12-31" });
    expect(r.overdue).toBe(true);
    expect(r.milestones[0].daysLate).toBe(2);
  });
  it("mốc đạt đúng hạn", () => {
    const r = evaluate({ ...base, today: "2026-12-31", done: ["2026-12-28", null, null, null] });
    expect(r.milestones[0].state).toBe("DONE");
    expect(r.current).toBe(2);
  });
  it("gia hạn cộng cho mốc chưa đạt", () => {
    const r = evaluate({ ...base, today: "2026-12-31", extendDays: 5 });
    expect(r.overdue).toBe(false);
  });
  it("Chờ dự án chưa tới ngày xem lại thì không tính trễ", () => {
    const r = evaluate({ ...base, today: "2027-03-01", track: "WAITING_PROJECT", waitUntil: "2027-04-01" });
    expect(r.overdue).toBe(false);
  });
  it("không có ngày nhận", () => {
    expect(evaluate({ receivedAt: null, today: "2026-12-31", done: [null, null, null, null] }).overdue).toBe(false);
  });
});

describe("milestoneReached", () => {
  it("không nghe máy = chưa đạt", () => expect(milestoneReached({ result: "NO_ANSWER", hasContactInfo: false, hasFutureDate: false })).toBe(0));
  it("gặp được + có đầu mối = mốc 2", () => expect(milestoneReached({ result: "REACHED", hasContactInfo: true, hasFutureDate: false })).toBe(2));
  it("hẹn gặp không có ngày = mốc 1", () => expect(milestoneReached({ result: "MEETING_SET", hasContactInfo: true, hasFutureDate: false })).toBe(1));
  it("đơn thử = mốc 4", () => expect(milestoneReached({ result: "ORDER_TRIAL", hasContactInfo: true, hasFutureDate: false })).toBe(4));
});
