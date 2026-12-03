import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  deleteMany: vi.fn((args: unknown) => args),
  createMany: vi.fn((args: unknown) => args),
  tx: vi.fn(async (ops: unknown[]) => ops),
}));

vi.mock("@hoanggia/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hoanggia/db")>()),
  prisma: { purchaseLine: { deleteMany: db.deleteMany, createMany: db.createMany }, $transaction: db.tx },
}));

import { toPurchaseLines, savePurchaseLines } from "./purchaseLines";
import type { AmisSaleOrder } from "./amis";

const order = (o: Partial<AmisSaleOrder> = {}): AmisSaleOrder =>
  ({
    id: 1,
    sale_order_no: "DH001",
    account_name: "CÔNG TY A",
    account_code: "A",
    sale_order_date: "2025-03-10T00:00:00+07:00",
    revenue_status: "Đã ghi",
    is_deleted: false,
    sale_order_product_mappings: [
      { product_code: "TUI01", description: "Túi PE", unit: "Cái", amount: 100, price: 5, total: 500 },
      { product_code: "TUI02", description: "Túi", unit: "Cái", amount: 2, price: 5, total: 10, custom_field4: "Hàng mẫu" },
      { product_code: "TUI03", description: "Túi OPP", unit: "Kg", amount: 3, price: 20 },
    ],
    ...o,
  }) as AmisSaleOrder;

describe("toPurchaseLines", () => {
  it("bỏ dòng mẫu, tự tính thành tiền khi thiếu total", () => {
    const rows = toPurchaseLines(order());
    expect(rows.map((r) => [r.itemCode, r.lineNo, r.quantity, r.value])).toEqual([
      ["TUI01", 0, 100, 500],
      ["TUI03", 2, 3, 60],
    ]);
    expect(rows[0]).toMatchObject({ amisOrderId: 1, orderNo: "DH001", accountCode: "A", accountName: "CÔNG TY A", unit: "Cái" });
  });

  it.each([
    ["đơn nháp", { revenue_status: "Bản nháp" }],
    ["huỷ ghi", { revenue_status: "Huỷ ghi" }],
    ["từ chối ghi", { revenue_status: "Từ chối ghi" }],
    ["đã xoá", { is_deleted: true }],
    ["đơn mẫu", { sale_order_name: "Hàng mẫu" }],
    ["thiếu ngày", { sale_order_date: null }],
    ["thiếu khách", { account_name: null }],
    ["không có hàng", { sale_order_product_mappings: null }],
  ])("không lấy %s", (_name, patch) => {
    expect(toPurchaseLines(order(patch as Partial<AmisSaleOrder>))).toEqual([]);
  });

  it("lấy đơn trước 01/04/2026", () => {
    expect(toPurchaseLines(order({ sale_order_date: "2022-01-05" }))).toHaveLength(2);
  });
});

describe("savePurchaseLines", () => {
  beforeEach(() => vi.clearAllMocks());

  it("xoá rồi ghi lại theo đơn; đơn huỷ chỉ bị xoá; đơn lặp tính một lần", async () => {
    const n = await savePurchaseLines([order(), order(), order({ id: 2, revenue_status: "Huỷ ghi" })]);
    expect(n).toBe(2);
    expect(db.deleteMany).toHaveBeenCalledWith({ where: { amisOrderId: { in: [1, 2] } } });
    expect((db.createMany.mock.calls[0][0] as { data: unknown[] }).data).toHaveLength(2);
    expect(db.tx).toHaveBeenCalledTimes(1);
  });

  it("không làm gì khi không có đơn", async () => {
    expect(await savePurchaseLines([])).toBe(0);
    expect(db.tx).not.toHaveBeenCalled();
  });
});
