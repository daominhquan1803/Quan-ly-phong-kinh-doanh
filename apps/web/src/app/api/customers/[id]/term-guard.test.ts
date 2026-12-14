import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Thời hạn công nợ chỉ quản trị hệ thống (ADMIN FULL) được đổi.
const h = vi.hoisted(() => ({ auth: vi.fn(), update: vi.fn() }));
const TARGET = { id: "c1", customerCode: "KH1", salesEmployeeId: "u1", paymentTermType: "DAYS_FROM_INVOICE", paymentTermDays: 30, paymentTermMonthOffset: null };
vi.mock("@/lib/auth", () => ({ auth: h.auth }));
vi.mock("@hoanggia/db", () => ({
  prisma: {
    customer: { findUnique: vi.fn(async () => TARGET), update: h.update },
    debtInvoice: { findMany: vi.fn(async () => []), updateMany: vi.fn(async () => ({ count: 0 })) },
  },
}));

import { PATCH } from "./route";

const patch = (body: unknown) =>
  PATCH(new NextRequest("http://localhost/api/customers/c1", { method: "PATCH", body: JSON.stringify(body) }), { params: { id: "c1" } });
const as = (role: string, accessLevel?: string) => h.auth.mockResolvedValue({ user: { id: "u1", role, accessLevel } });
const sameTerm = { paymentTermType: "DAYS_FROM_INVOICE", paymentTermDays: 30, paymentTermMonthOffset: null };

beforeEach(() => {
  vi.clearAllMocks();
  h.update.mockResolvedValue(TARGET);
});

describe.each([
  ["NVKD", "SALES", undefined],
  ["Admin kinh doanh", "ADMIN", "OPERATOR"],
])("%s", (_n, role, level) => {
  beforeEach(() => as(role, level));

  it("đổi số ngày hoặc đòi tính lại hạn -> 403, không ghi", async () => {
    expect((await patch({ ...sameTerm, paymentTermDays: 90 })).status).toBe(403);
    expect((await patch({ recomputeDueDates: true })).status).toBe(403);
    expect(h.update).not.toHaveBeenCalled();
  });

  it("lưu thông tin khác, gửi lại đúng thời hạn đang có -> 200", async () => {
    expect((await patch({ ...sameTerm, contactPerson: "Lan" })).status).toBe(200);
  });
});

it("quản trị hệ thống đổi được", async () => {
  as("ADMIN", "FULL");
  expect((await patch({ ...sameTerm, paymentTermDays: 60 })).status).toBe(200);
});
