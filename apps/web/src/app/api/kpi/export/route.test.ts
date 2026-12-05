import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ auth: vi.fn(), get: vi.fn(), build: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: h.auth }));
vi.mock("@/lib/kpi-snapshot", () => ({ getKpiForMonth: h.get, KpiLockError: class extends Error {} }));
vi.mock("@/lib/kpi-export", () => ({ buildKpiWorkbook: h.build, kpiFileName: () => "f.xlsx" }));

import { GET } from "./route";

const get = (qs = "year=2026&month=11") => GET(new NextRequest(`http://localhost/api/kpi/export?${qs}`));
const user = (id: string, role: string, accessLevel?: string) => h.auth.mockResolvedValue({ user: { id, role, accessLevel } });

beforeEach(() => {
  vi.clearAllMocks();
  h.get.mockResolvedValue({ lock: null, data: { sales: [{ employeeId: "s1" }], admins: [{ adminId: "a1" }] } });
  h.build.mockResolvedValue(Buffer.alloc(4));
});

describe("GET /api/kpi/export", () => {
  it.each([
    ["q", "ADMIN", "FULL", { kind: "all" }],
    ["v", "ADMIN", "VIEWER", { kind: "all" }],
    ["a1", "ADMIN", "OPERATOR", { kind: "admin", adminId: "a1" }],
    ["s1", "SALES", undefined, { kind: "sales", employeeId: "s1" }],
  ])("phạm vi của %s %s %s", async (id, role, level, scope) => {
    user(id, role, level);
    expect((await get()).status).toBe(200);
    expect(h.build.mock.calls[0][0].scope).toEqual(scope);
  });

  it("không có phiếu -> 404", async () => {
    user("s9", "SALES");
    expect((await get()).status).toBe(404);
  });

  it("tháng sai -> 400; chưa đăng nhập -> 401", async () => {
    user("q", "ADMIN", "FULL");
    expect((await get("year=2026&month=13")).status).toBe(400);
    h.auth.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
  });
});
