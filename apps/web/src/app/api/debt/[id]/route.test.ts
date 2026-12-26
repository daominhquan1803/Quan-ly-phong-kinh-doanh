import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// PATCH /api/debt/[id]: NVKD chỉ được điền ngày dự kiến thanh toán LẦN ĐẦU,
// sau đó chỉ ADMIN sửa được (tránh tự đổi ngày để né trượt kế hoạch thu).

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: h.auth }));
vi.mock("@hoanggia/db", () => ({
  prisma: { debtInvoice: { findUnique: h.find, update: h.update } },
}));

import { PATCH, POST } from "./route";

const patch = (body: unknown) =>
  PATCH(
    new NextRequest("http://test/api/debt/d1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: { id: "d1" } }
  );

const inv = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  salesEmployeeId: "u1",
  expectedPaymentDate: null,
  ...over,
});

describe("PATCH /api/debt/[id] — quyền sửa ngày dự kiến", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.update.mockResolvedValue({});
  });

  it("NVKD điền ngày lần đầu (đang trống) thì được", async () => {
    h.auth.mockResolvedValue({ user: { id: "u1", role: "SALES" } });
    h.find.mockResolvedValue(inv());
    expect((await patch({ expectedPaymentDate: "2026-11-30" })).status).toBe(200);
    expect(h.update).toHaveBeenCalledTimes(1);
  });

  it("NVKD gửi lại đúng ngày đang có thì không bị chặn oan", async () => {
    h.auth.mockResolvedValue({ user: { id: "u1", role: "SALES" } });
    h.find.mockResolvedValue(inv({ expectedPaymentDate: new Date(2026, 10, 20) }));
    expect((await patch({ expectedPaymentDate: "2026-11-20" })).status).toBe(200);
  });

  it("NVKD đổi sang ngày khác hoặc xoá ngày đã điền thì bị chặn", async () => {
    h.auth.mockResolvedValue({ user: { id: "u1", role: "SALES" } });
    h.find.mockResolvedValue(inv({ expectedPaymentDate: new Date(2026, 10, 20) }));
    expect((await patch({ expectedPaymentDate: "2026-12-05" })).status).toBe(403);
    expect((await patch({ expectedPaymentDate: null })).status).toBe(403);
    expect(h.update).not.toHaveBeenCalled();
  });

  it("ADMIN đổi ngày đã điền thì được", async () => {
    h.auth.mockResolvedValue({ user: { id: "admin", role: "ADMIN" } });
    h.find.mockResolvedValue(inv({ expectedPaymentDate: new Date(2026, 10, 20) }));
    const res = await patch({ expectedPaymentDate: "2026-12-05" });
    expect(res.status).toBe(200);
    expect(h.update).toHaveBeenCalledTimes(1);
  });
});

describe("duyệt ngày hẹn thu sang tháng sau tháng đến hạn", () => {
  const post = (approve: boolean) =>
    POST(new NextRequest("http://test/api/debt/d1", { method: "POST", body: JSON.stringify({ approve }) }), { params: { id: "d1" } });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 15));
    h.update.mockResolvedValue({});
  });
  afterEach(() => vi.useRealTimers());

  const sales = { user: { id: "u1", role: "SALES" } };
  const run = async (user: unknown, due: Date, date: string) => {
    h.auth.mockResolvedValue(user);
    h.find.mockResolvedValue(inv({ dueDate: due }));
    expect((await patch({ expectedPaymentDate: date })).status).toBe(200);
    return h.update.mock.calls.at(-1)![0].data;
  };

  it("NVKD hẹn sau tháng đến hạn: chờ duyệt, kế hoạch giữ theo hạn nợ", async () => {
    const data = await run(sales, new Date(2026, 10, 20), "2026-12-05");
    expect(data.expectedPaymentDate).toEqual(new Date(2026, 10, 20));
    expect(data.pendingExpectedDate).toEqual(new Date(2026, 11, 5));
  });

  it("hoá đơn quá hạn: hẹn tháng này không cần duyệt, hẹn tháng sau thì chờ duyệt và giữ cuối tháng này", async () => {
    expect((await run(sales, new Date(2026, 8, 1), "2026-11-25")).pendingExpectedDate).toBeNull();
    const data = await run(sales, new Date(2026, 8, 1), "2026-12-05");
    expect(data.expectedPaymentDate).toEqual(new Date(2026, 10, 30));
  });

  it("admin vận hành cũng phải chờ duyệt; quản trị hệ thống thì không", async () => {
    const operator = { user: { id: "a2", role: "ADMIN", accessLevel: "OPERATOR" } };
    expect((await run(operator, new Date(2026, 10, 20), "2026-12-05")).pendingExpectedDate).toEqual(new Date(2026, 11, 5));
    const boss = { user: { id: "a1", role: "ADMIN", accessLevel: "FULL" } };
    expect((await run(boss, new Date(2026, 10, 20), "2026-12-05")).pendingExpectedDate).toBeNull();
  });

  it("chỉ quản trị hệ thống duyệt được; duyệt thì ngày hẹn có hiệu lực, không duyệt thì bỏ", async () => {
    h.find.mockResolvedValue({ pendingExpectedDate: new Date(2026, 11, 5) });
    h.auth.mockResolvedValue({ user: { id: "a2", role: "ADMIN", accessLevel: "OPERATOR" } });
    expect((await post(true)).status).toBe(403);
    h.auth.mockResolvedValue({ user: { id: "a1", role: "ADMIN" } });
    expect((await post(true)).status).toBe(200);
    expect(h.update.mock.calls.at(-1)![0].data).toEqual({ pendingExpectedDate: null, expectedPaymentDate: new Date(2026, 11, 5) });
    await post(false);
    expect(h.update.mock.calls.at(-1)![0].data).toEqual({ pendingExpectedDate: null });
  });
});
