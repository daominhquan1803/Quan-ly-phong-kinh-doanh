import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  logCreate: vi.fn(async () => ({ id: "log" })),
  logUpdate: vi.fn(async () => ({})),
  logFindFirst: vi.fn(),
  deleteMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
  createMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
}));

vi.mock("@hoanggia/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hoanggia/db")>()),
  prisma: {
    syncLog: { create: db.logCreate, update: db.logUpdate, findFirst: db.logFindFirst },
    purchaseLine: { deleteMany: db.deleteMany, createMany: db.createMany },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
    $executeRaw: vi.fn(async () => 1),
  },
}));
vi.mock("../logger", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

import { runPurchaseHistoryBackfill, runPurchaseHistoryBackfillIfNeeded } from "./amis";

const amis = (orders: unknown[]) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (url.includes("/Account") ? { success: true, data: "token" } : { success: true, data: orders }),
    })),
  );

const order = {
  id: 7,
  sale_order_no: "DH7",
  account_name: "A",
  account_code: "A",
  sale_order_date: "2024-05-01",
  revenue_status: "Đã ghi",
  is_deleted: false,
  sale_order_product_mappings: [{ product_code: "X", amount: 1, total: 10 }],
};

describe("nạp lịch sử mua", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AMIS_APP_ID = "test";
    process.env.AMIS_CLIENT_SECRET = "test";
  });

  it("ghi dòng mua rồi dọn dòng cũ không còn trên AMIS", async () => {
    amis([order]);
    const r = await runPurchaseHistoryBackfill("TEST");
    expect(r.status).toBe("SUCCESS");
    expect(db.createMany).toHaveBeenCalledTimes(1);
    expect(db.deleteMany).toHaveBeenLastCalledWith({ where: { syncedAt: { lt: expect.any(Date) } } });
  });

  it("AMIS trả rỗng: báo lỗi, không dọn gì", async () => {
    amis([]);
    const r = await runPurchaseHistoryBackfill("TEST");
    expect(r.status).toBe("FAILED");
    expect(db.deleteMany).not.toHaveBeenCalled();
  });

  it("lần gần nhất thành công và không phải Chủ nhật: bỏ qua", async () => {
    db.logFindFirst.mockResolvedValue({ status: "SUCCESS" });
    amis([order]);
    await runPurchaseHistoryBackfillIfNeeded(new Date("2026-12-02T02:30:00+07:00"));
    expect(db.logCreate).not.toHaveBeenCalled();
  });

  it.each([
    ["chưa chạy lần nào", null, "2026-12-02T02:30:00+07:00"],
    ["lần gần nhất lỗi", { status: "FAILED" }, "2026-12-02T02:30:00+07:00"],
    ["Chủ nhật", { status: "SUCCESS" }, "2026-12-06T02:30:00+07:00"],
  ])("%s: chạy lại", async (_n, last, now) => {
    db.logFindFirst.mockResolvedValue(last);
    amis([order]);
    await runPurchaseHistoryBackfillIfNeeded(new Date(now as string));
    expect(db.logCreate).toHaveBeenCalledTimes(1);
  });
});
