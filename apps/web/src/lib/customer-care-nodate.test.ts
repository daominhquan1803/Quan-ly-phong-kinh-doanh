import { describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({ users: vi.fn(), logs: vi.fn() }));
vi.mock("@hoanggia/db", () => ({
  prisma: { user: { findMany: h.users }, customerCareLog: { findMany: h.logs } },
  normalizeCustomerCode: (s: string) => s,
}));
import { getCareDetails } from "./customer-care-team";

const log = (id: string, customerId: string, result?: string) => ({
  id, customerId, employeeId: "u1", outcome: "NORMAL", channel: "ZALO", note: null, issueType: null,
  expectedMonth: null, needGroup: null, needValueBand: null, createdAt: new Date("2026-12-10T02:00:00Z"),
  photos: [], employee: { name: "A" }, customer: { customerCode: customerId, customerName: customerId },
  spotCheck: result ? { result } : null,
});

describe("ảnh không có ngày", () => {
  it("vẫn hiện trong chi tiết nhưng không đếm; lần đã xác minh đúng vẫn đếm", async () => {
    h.users.mockResolvedValue([{ id: "u1", name: "A" }]);
    h.logs.mockResolvedValue([log("1", "c1", "NO_DATE"), log("2", "c2"), log("3", "c3", "OK")]);
    const r = await getCareDetails({ date: "2026-12-10" });
    expect(r.details.map((d) => d.check)).toEqual(["NO_DATE", null, "OK"]);
    expect(r.members[0]).toMatchObject({ customers: 2, logs: 2 });
  });
});
