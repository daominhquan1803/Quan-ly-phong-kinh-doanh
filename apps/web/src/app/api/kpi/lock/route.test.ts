import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ auth: vi.fn(), lock: vi.fn(), reopen: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: h.auth }));
vi.mock("@hoanggia/db", () => ({ prisma: {} }));
vi.mock("@/lib/kpi-snapshot", () => {
  class KpiLockError extends Error { constructor(m: string, public status: number) { super(m); } }
  return { KpiLockError, lockMonth: h.lock, reopenMonth: h.reopen, getKpiForMonth: vi.fn(), collectWarnings: vi.fn(), getActiveSnapshot: vi.fn() };
});

import { POST, DELETE } from "./route";
import { KpiLockError } from "@/lib/kpi-snapshot";

const req = (method: string, body: object) => new NextRequest("http://localhost/api/kpi/lock", { method, body: JSON.stringify(body) });
const as = (accessLevel: string) => h.auth.mockResolvedValue({ user: { id: "u", role: "ADMIN", accessLevel } });

beforeEach(() => vi.clearAllMocks());

describe("/api/kpi/lock", () => {
  it("OPERATOR không được chốt", async () => {
    as("OPERATOR");
    expect((await POST(req("POST", { year: 2026, month: 10 }))).status).toBe(403);
    expect(h.lock).not.toHaveBeenCalled();
  });
  it("FULL chốt được; lỗi chốt giữ mã", async () => {
    as("FULL");
    expect((await POST(req("POST", { year: 2026, month: 10 }))).status).toBe(201);
    h.lock.mockRejectedValue(new KpiLockError("đã chốt", 409));
    expect((await POST(req("POST", { year: 2026, month: 10 }))).status).toBe(409);
  });
  it("mở chốt thiếu lý do -> 400", async () => {
    as("FULL");
    expect((await DELETE(req("DELETE", { year: 2026, month: 10, reason: " " }))).status).toBe(400);
    expect(h.reopen).not.toHaveBeenCalled();
  });
});
