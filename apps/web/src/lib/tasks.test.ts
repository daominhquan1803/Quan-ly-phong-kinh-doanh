import { describe, expect, it } from "vitest";
import { addToStat, canDo, emptyStat, evidenceError, hasUnknownPhoto, isOverdue, needsPhotoDate, photoDateFlag, takenDateFrom, type StatTask } from "./tasks";

const bytes = (s: string) => new TextEncoder().encode(s);
const now = new Date("2026-12-20T00:00:00Z");

describe("giao việc", () => {
  it("quá hạn chỉ tính việc còn mở", () => {
    const dueAt = "2026-12-19T00:00:00Z";
    expect(isOverdue({ status: "RETURNED", dueAt }, now)).toBe(true);
    expect(isOverdue({ status: "SUBMITTED", dueAt }, now)).toBe(false);
  });

  it("chuyển trạng thái", () => {
    expect(canDo("approve", "SUBMITTED")).toBe(true);
    expect(canDo("approve", "NEW")).toBe(false);
    expect(canDo("cancel", "APPROVED")).toBe(false);
    expect(canDo("submit", "SUBMITTED")).toBe(false);
  });

  it("đọc ngày chụp: EXIF ưu tiên ngày sớm nhất, rồi tới tên file", () => {
    expect(takenDateFrom(bytes("xx 2026:12:14 09:00:00 .. 2026:12:10 08:00:00"), "a.jpg")).toBe("2026-12-10");
    expect(takenDateFrom(bytes("none"), "Screenshot_20261214-101500.png")).toBe("2026-12-14");
    expect(takenDateFrom(bytes("none"), "image.png")).toBeNull();
    expect(takenDateFrom(bytes("none"), "IMG_20261399.jpg")).toBeNull();
  });

  it("nhãn ngày ảnh", () => {
    expect(photoDateFlag("2026-12-19", "2026-12-20")).toBe("OK");
    expect(photoDateFlag("2026-12-18", "2026-12-20")).toBe("STALE");
    expect(photoDateFlag(null, "2026-12-20")).toBe("UNKNOWN");
    expect(hasUnknownPhoto([{ dateFlag: "OK" }, { dateFlag: "UNKNOWN" }])).toBe(true);
    expect(needsPhotoDate("QUOTE")).toBe(false);
    expect(needsPhotoDate("CARE")).toBe(true);
    expect(hasUnknownPhoto([{ dateFlag: "STALE" }, { dateFlag: null }])).toBe(false);
  });

  it("bằng chứng khi Báo xong", () => {
    const base = { result: "xong", fileCount: 0, links: [] as string[], amount: null };
    expect(evidenceError("OTHER", base)).toMatch(/bằng chứng/);
    expect(evidenceError("OTHER", { ...base, links: ["javascript:alert(1)"] })).toMatch(/http/);
    expect(evidenceError("OTHER", { ...base, fileCount: 1 })).toBeNull();
    expect(evidenceError("DEBT", { ...base, fileCount: 1 })).toMatch(/số tiền/);
    expect(evidenceError("DEBT", { ...base, amount: 5_000_000 })).toBeNull();
    expect(evidenceError("DEBT", { ...base, amount: 0 })).toMatch(/bằng chứng/);
  });

  it("chỉ số: đúng hạn, trễ, trả lại", () => {
    const t = (p: Partial<StatTask>): StatTask => ({
      assigneeId: "a",
      status: "APPROVED",
      dueAt: new Date("2026-12-18T00:00:00Z"),
      submittedAt: new Date("2026-12-17T00:00:00Z"),
      submissions: 1,
      returns: 0,
      ...p,
    });
    const s = emptyStat();
    for (const x of [
      t({}),
      t({ submittedAt: new Date("2026-12-19T00:00:00Z"), returns: 1, submissions: 2 }),
      t({ status: "NEW", submittedAt: null, submissions: 0 }),
      t({ status: "SUBMITTED" }),
      t({ status: "CANCELLED" }),
    ])
      addToStat(s, x, now);
    expect(s).toEqual({ assigned: 4, onTime: 1, late: 2, returned: 1, onTimeBase: 3, submittedTasks: 3 });
  });
});
