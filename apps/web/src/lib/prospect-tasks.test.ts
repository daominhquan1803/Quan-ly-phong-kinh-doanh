import { describe, expect, it } from "vitest";
import { planGroups } from "./prospect-tasks-plan";

const r = (assigneeId: string, companyName: string, current: number | null, dueAt: string | null) => ({ assigneeId, companyName, current, dueAt });

describe("planGroups", () => {
  it("gộp theo người, mốc, ngày hạn", () => {
    const g = planGroups([r("a", "X", 1, "2026-12-29"), r("a", "Y", 1, "2026-12-29"), r("b", "Z", 1, "2026-12-29")], "2026-12-25");
    expect(g.length).toBe(2);
    expect(g.find((x) => x.assigneeId === "a")!.companies).toEqual(["X", "Y"]);
  });
  it("bỏ mốc xa quá 7 ngày và khách không còn mốc", () => {
    expect(planGroups([r("a", "X", 2, "2027-01-12"), r("a", "Y", null, null)], "2026-12-25")).toEqual([]);
  });
  it("mốc đã quá hạn vẫn vào kế hoạch", () => {
    expect(planGroups([r("a", "X", 1, "2026-12-20")], "2026-12-25").length).toBe(1);
  });
  it("ngày hạn khác nhau tách việc riêng", () => {
    expect(planGroups([r("a", "X", 1, "2026-12-29"), r("a", "Y", 1, "2026-12-30")], "2026-12-25").length).toBe(2);
  });
});
