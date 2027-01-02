import { describe, it, expect, vi } from "vitest";

// DB giả rỗng: mọi bảng không có dòng nào, chỉ có tài khoản trưởng phòng.
vi.mock("@hoanggia/db", async (orig) => {
  const none: Record<string, unknown> = { findMany: [], findFirst: null, findUnique: null, count: 0, groupBy: [], aggregate: { _sum: {} } };
  const table = (name: string) =>
    new Proxy({}, { get: (_, op: string) => async () => (name === "user" && op === "findFirst" ? { id: "h", name: "TP" } : none[op]) });
  return { ...(await orig<object>()), loadForcedTouchIds: async () => new Set(), prisma: new Proxy({}, { get: (_, name: string) => table(name) }) };
});

import { approvalPct, deptSalesScore, getHeadKpi, pctScore } from "./head-kpi";

describe("KPI trưởng phòng", () => {
  it("doanh số phòng: theo tỉ lệ, thưởng từ 110%", () => {
    expect(deptSalesScore(50, 100)).toBe(12.5);
    expect(deptSalesScore(105, 100)).toBe(25);
    expect(deptSalesScore(120, 100)).toBe(29);
    expect(deptSalesScore(10, 0)).toBe(0);
  });

  it("mục tỉ lệ: không phát sinh = đủ điểm", () => {
    expect(pctScore(null, 20)).toBe(20);
    expect(pctScore(50, 20)).toBe(10);
  });

  it("duyệt trong 2 ngày làm việc, bỏ Chủ nhật, chưa tới hạn chưa tính", () => {
    const at = (s: string) => new Date(`${s}+07:00`);
    const fri = at("2026-12-11T10:00:00"); // thứ Sáu → hạn hết thứ Hai 14/12
    const r = approvalPct(
      [
        { submittedAt: fri, decidedAt: at("2026-12-14T17:00:00") },
        { submittedAt: fri, decidedAt: at("2026-12-15T08:00:00") },
        { submittedAt: fri, decidedAt: null },
        { submittedAt: at("2026-12-16T09:00:00"), decidedAt: null },
      ],
      at("2026-12-16T12:00:00")
    );
    expect(r).toMatchObject({ total: 3, onTime: 1 });
  });

  it("chạy trọn tháng không có dữ liệu: đủ 8 mục, mỗi tuần 5 mục x 20", async () => {
    const kpi = await getHeadKpi(2027, 1, [], new Date("2027-02-02T00:00:00Z"));
    expect(kpi!.items.map((i) => i.max)).toEqual([25, 15, 10, 10, 15, 10, 10, 5]);
    expect(kpi!.weeks.every((w) => w.items.length === 5 && w.items.every((i) => i.max === 20))).toBe(true);
    expect(kpi!.total).toBe(40); // công nợ 15 + chăm sóc 10 + điều hành 10 + chất lượng 5
  });
});
