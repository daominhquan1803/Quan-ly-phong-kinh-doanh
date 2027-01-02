import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  findFirst: vi.fn(), aggregate: vi.fn(), create: vi.fn(), updateMany: vi.fn(),
  users: vi.fn(), user: vi.fn(), notes: vi.fn(), sales: vi.fn(), admin: vi.fn(),
}));
vi.mock("@hoanggia/db", () => ({
  prisma: {
    kpiMonthSnapshot: { findFirst: h.findFirst, aggregate: h.aggregate, create: h.create, updateMany: h.updateMany },
    kpiReviewNote: { findMany: h.notes },
    user: { findMany: h.users, findUnique: h.user },
  },
}));
vi.mock("./kpi-metrics", () => ({ getKpiMonthlyReport: h.sales }));
vi.mock("./admin-kpi", () => ({ getAdminKpi: h.admin }));
vi.mock("./head-kpi", () => ({ getHeadKpi: vi.fn().mockResolvedValue(null) }));

import { collectWarnings, getKpiForMonth, lockMonth, reopenMonth, assertMonthOpen, type KpiData } from "./kpi-snapshot";

const AFTER = new Date("2026-11-02T00:00:00Z");
const row = (o: object = {}) => ({ employeeId: "s1", employeeName: "NV A", hasManualEntry: true, weightRevenue: 30, weightRevenueSX: 20, weightNewCustomers: 10, weightVisit: 10, ...o });
const adminKpi = (o: object = {}) => ({ manual: { documentsPct: "100", attitudeScore: "4" }, corrections: [], ratings: [{}], lateLines: [], ...o });
const data = (sales: object, kpi: object) => ({ schema: 1, sales: [sales], admins: [{ adminId: "a1", adminName: "AD", kpi }], notes: {} }) as unknown as KpiData;

beforeEach(() => {
  vi.clearAllMocks();
  h.findFirst.mockResolvedValue(null);
  h.aggregate.mockResolvedValue({ _max: { version: null } });
  h.users.mockResolvedValue([{ id: "a1", name: "AD" }]);
  h.notes.mockResolvedValue([{ userId: "s1", note: "Tốt" }]);
  h.sales.mockResolvedValue([row()]);
  h.admin.mockResolvedValue(adminKpi());
});

describe("kpi-snapshot", () => {
  it("không cảnh báo khi đủ dữ liệu", () => {
    expect(collectWarnings(data(row(), adminKpi()), 1)).toEqual([]);
  });

  it("cảnh báo đủ các mục thiếu", () => {
    const w = collectWarnings(
      data(row({ hasManualEntry: false, weightVisit: 20 }), adminKpi({ manual: null, corrections: [{ cause: null }], ratings: [], lateLines: [{ reason: { status: "PENDING" } }] })),
      3
    );
    expect(w).toHaveLength(6);
  });

  it("có bản chốt thì không tính lại", async () => {
    h.findFirst.mockResolvedValue({ version: 1, lockedAt: AFTER, lockedById: "u", data: data(row(), adminKpi()) });
    h.user.mockResolvedValue({ name: "Quân" });
    const r = await getKpiForMonth(2026, 10);
    expect(r.lock?.lockedByName).toBe("Quân");
    expect(h.sales).not.toHaveBeenCalled();
  });

  it("chốt lại tăng version, lưu nhận xét", async () => {
    h.aggregate.mockResolvedValue({ _max: { version: 2 } });
    await lockMonth(2026, 10, "u", AFTER);
    const d = h.create.mock.calls[0][0].data;
    expect(d.version).toBe(3);
    expect(d.data.notes).toEqual({ s1: "Tốt" });
  });

  it("chặn chốt tháng chưa kết thúc (giờ VN) và tháng đã chốt", async () => {
    await expect(lockMonth(2026, 10, "u", new Date("2026-10-31T16:59:00Z"))).rejects.toMatchObject({ status: 400 });
    h.findFirst.mockResolvedValue({ id: "x" });
    await expect(lockMonth(2026, 10, "u", AFTER)).rejects.toMatchObject({ status: 409 });
    await expect(assertMonthOpen(2026, 10)).rejects.toMatchObject({ status: 409 });
  });

  it("mở chốt tháng chưa chốt -> 409", async () => {
    h.updateMany.mockResolvedValue({ count: 0 });
    await expect(reopenMonth(2026, 10, "u", "sai số")).rejects.toMatchObject({ status: 409 });
  });
});
