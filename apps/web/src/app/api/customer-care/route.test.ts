import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ auth: vi.fn(), customer: vi.fn(), photos: vi.fn(), contact: vi.fn(), create: vi.fn(), action: vi.fn(), raw: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: h.auth }));
vi.mock("@/lib/customer-care-alerts", () => ({ lostMessages: vi.fn() }));
vi.mock("@hoanggia/db", () => {
  const prisma = {
    customer: { findUnique: h.customer }, careLogPhoto: { count: h.photos }, customerContact: { count: h.contact },
    customerCareLog: { create: h.create }, keyAction: { create: h.action }, $queryRaw: h.raw,
    $transaction: (fn: (tx: unknown) => unknown): unknown => fn(prisma),
  };
  return { prisma, normalizeCustomerCode: (s: string) => s };
});
import { POST } from "./route";

const base = { customerId: "c1", channel: "CALL", outcome: "NORMAL", note: "ổn", photoIds: ["p"] };
const next = { content: "gửi mẫu", dueDate: "2026-12-10" };
const post = (b: object) => POST(new NextRequest("http://localhost/api/customer-care", { method: "POST", body: JSON.stringify(b) }));

beforeEach(() => {
  vi.clearAllMocks();
  h.auth.mockResolvedValue({ user: { id: "u1", role: "SALES", accessLevel: "FULL" } });
  h.customer.mockResolvedValue({ id: "c1", salesEmployeeId: "u1", keyAccounts: [{ id: "k" }] });
  h.photos.mockResolvedValue(1);
  h.contact.mockResolvedValue(1);
  h.create.mockResolvedValue({ id: "l", customerId: "c1", outcome: "NORMAL" });
  h.raw.mockResolvedValue([]);
});

describe("ảnh minh chứng", () => {
  it("ảnh đã dùng cho lần ghi trước: 400, nêu khách và ngày giờ Việt Nam", async () => {
    h.raw.mockResolvedValue([{ customerName: "Công ty A", createdAt: new Date("2026-12-01T18:00:00Z") }]);
    const res = await post({ ...base, contactId: "ct", nextAction: next });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("Công ty A ngày 02/12/2026");
    expect(h.create).not.toHaveBeenCalled();
  });
});

describe("ghi chăm sóc khách trọng điểm", () => {
  it("thiếu người liên hệ hoặc việc tiếp theo: 400", async () => {
    expect((await post({ ...base, nextAction: next })).status).toBe(400);
    expect((await post({ ...base, contactId: "ct" })).status).toBe(400);
    expect(h.create).not.toHaveBeenCalled();
  });
  it("đủ: lưu log và tạo hành động", async () => {
    expect((await post({ ...base, contactId: "ct", nextAction: next })).status).toBe(201);
    expect(h.action).toHaveBeenCalledWith({ data: { customerId: "c1", content: "gửi mẫu", assigneeId: "u1", dueDate: new Date("2026-12-09T17:00:00Z") } });
  });
  it("không liên lạc được: không cần người, vẫn cần việc tiếp theo", async () => {
    expect((await post({ ...base, outcome: "NO_CONTACT", nextAction: next })).status).toBe(201);
  });
  it("người liên hệ của khách khác: 400", async () => {
    h.contact.mockResolvedValue(0);
    expect((await post({ ...base, contactId: "x", nextAction: next })).status).toBe(400);
  });
});
