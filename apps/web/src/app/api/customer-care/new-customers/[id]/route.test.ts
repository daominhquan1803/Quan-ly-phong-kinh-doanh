import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { auth, db } = vi.hoisted(() => ({
  auth: vi.fn(),
  db: {
    newCustomer: { findUnique: vi.fn(), update: vi.fn() },
    newCustomerNote: { create: vi.fn(), findMany: vi.fn() },
    order: { findMany: vi.fn(), findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@hoanggia/db", async (orig) => ({ ...(await orig<object>()), prisma: db }));

import { PATCH } from "./route";

const call = (body: object) => PATCH(new NextRequest("http://x", { method: "PATCH", body: JSON.stringify(body) }), { params: { id: "c1" } });
const sales = (id: string) => ({ user: { id, role: "SALES" } });
const boss = { user: { id: "boss", role: "ADMIN", accessLevel: "FULL" } };
const customer = { id: "c1", employeeId: "nv1", stage: "CARING", nameKey: "samju vina", contactedAt: new Date("2026-11-01"), dueAt: new Date("2026-12-31"), orderId: null, extendTo: null };
const log = { action: "log", text: "Đã gọi", nextAction: "Gửi mẫu", nextActionAt: "2026-12-15", stage: "CARING" };

beforeEach(() => {
  vi.clearAllMocks();
  db.newCustomer.findUnique.mockResolvedValue(customer);
  db.order.findMany.mockResolvedValue([]);
  db.newCustomerNote.findMany.mockResolvedValue([]);
});

describe("PATCH khách hàng mới", () => {
  it("người phụ trách ghi trao đổi được, có nhật ký", async () => {
    auth.mockResolvedValue(sales("nv1"));
    expect((await call(log)).status).toBe(200);
    expect(db.newCustomerNote.create).toHaveBeenCalledOnce();
  });
  it("NVKD khác bị 403", async () => {
    auth.mockResolvedValue(sales("nv2"));
    expect((await call(log)).status).toBe(403);
  });
  it("NVKD không được duyệt", async () => {
    auth.mockResolvedValue(sales("nv1"));
    expect((await call({ action: "review", approve: true })).status).toBe(403);
  });
  it("thiếu hạn bị 400", async () => {
    auth.mockResolvedValue(sales("nv1"));
    expect((await call({ ...log, nextActionAt: undefined })).status).toBe(400);
  });
  it("không duyệt phải có chỉ đạo và hạn", async () => {
    auth.mockResolvedValue(boss);
    db.newCustomer.findUnique.mockResolvedValue({ ...customer, stage: "CLOSE_REQUESTED" });
    expect((await call({ action: "review", approve: false })).status).toBe(400);
    expect((await call({ action: "review", approve: false, text: "Gọi lại", due: "2026-12-20" })).status).toBe(200);
  });
  it('"không phản hồi" khi chưa đủ 3 lần bị 400', async () => {
    auth.mockResolvedValue(sales("nv1"));
    expect((await call({ action: "requestClose", reason: "NO_RESPONSE", text: "Không nghe máy" })).status).toBe(400);
  });
  it("đã có đơn thì không ghi thêm", async () => {
    auth.mockResolvedValue(sales("nv1"));
    db.order.findMany.mockResolvedValue([{ id: "o", orderCode: "DH", customerName: "Samju Vina", orderDate: new Date("2026-11-05"), totalValue: 10, status: "NEW" }]);
    expect((await call(log)).status).toBe(400);
  });
});
