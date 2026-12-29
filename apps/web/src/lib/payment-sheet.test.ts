import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as XLSX from "xlsx";

const db = vi.hoisted(() => ({
  debtInvoice: { findMany: vi.fn(async () => []), update: vi.fn() },
  debtPayment: { findMany: vi.fn(async (): Promise<unknown[]> => []), create: vi.fn(async () => ({ id: "p1" })) },
  debtPaymentAllocation: { create: vi.fn() },
  debtImportBatch: { create: vi.fn(async () => ({ id: "b1" })), update: vi.fn(), findFirst: vi.fn() },
  user: { findFirst: vi.fn(async () => ({ id: "admin" })) },
  $transaction: vi.fn(),
}));
vi.mock("@hoanggia/db", () => ({ prisma: db, Prisma: {} }));

import { syncPaymentSheet } from "./payment-sheet";

function sheetResponse(dataRows: unknown[][]) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["STT", "NGÀY HẠCH TOÁN", "MÃ ĐỐI TƯỢNG", "ĐỐI TƯỢNG", "Diễn giải", "SỐ TIỀN"], ...dataRows]), "Trang tính1");
  return new Response(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
  vi.stubEnv("PAYMENT_SHEET_ID", "sheet");
  vi.stubEnv("PAYMENT_SHEET_FROM", "2026-12-27");
  vi.stubGlobal("fetch", vi.fn(async () => sheetResponse([
    ["", "26/12/2026", "V.VIFA", "VIFA", "Thu tiền VIFA", "11.579.760"],
    ["", "27/12/2026", "C.LUBTEX", "LUBTEX", "Thu tiền LUBTEX", "8.640.000"],
  ])));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("syncPaymentSheet", () => {
  it("chỉ lấy dòng từ ngày mốc; chạy thử không ghi gì", async () => {
    const r = await syncPaymentSheet({ dryRun: true });
    expect(r.newRows.map((x) => [x.customerCode, x.amount])).toEqual([["LUBTEX", 8_640_000]]);
    expect(db.debtImportBatch.create).not.toHaveBeenCalled();
    expect(db.debtPayment.create).not.toHaveBeenCalled();
  });

  it("ghi thật: tạo khoản tiền về; lần sau đã có thì không tạo lô mới", async () => {
    await syncPaymentSheet({});
    expect(db.debtPayment.create).toHaveBeenCalledTimes(1);
    const hash = (db.debtPayment.create.mock.calls[0] as unknown as [{ data: { sourceHash: string } }])[0].data.sourceHash;

    vi.clearAllMocks();
    db.debtPayment.findMany.mockImplementation(async () => [{ sourceHash: hash, amount: 8_640_000, paymentDate: null, rawDescription: null, customerCode: null }]);
    const again = await syncPaymentSheet({});
    expect(again.newRows).toEqual([]);
    expect(db.debtImportBatch.create).not.toHaveBeenCalled();
  });

  it("chưa đặt ngày mốc thì báo lỗi, không đọc sheet", async () => {
    vi.stubEnv("PAYMENT_SHEET_FROM", "");
    await expect(syncPaymentSheet({})).rejects.toThrow("ngày mốc");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sheet bị khoá link (trả trang đăng nhập) thì báo lỗi rõ", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { headers: { "content-type": "text/html" } })));
    await expect(syncPaymentSheet({})).rejects.toThrow("Không đọc được Google Sheet");
  });
});

describe("đối chiếu khi kế toán sửa/xoá dòng", () => {
  // Kho giả: đủ 3 kiểu truy vấn debtPayment.findMany mà luồng đồng bộ dùng.
  type P = { id: string; sourceHash: string; amount: number; paymentDate: Date; customerCode: string; customerName: string; rawDescription: string; matchStatus: string; allocations: { invoiceId: string; amount: number; matchMethod: string }[] };
  const stored = (over: Partial<P> = {}): P => ({ id: "old", sourceHash: "old-hash", amount: 8_640_000, paymentDate: new Date(2026, 11, 27), customerCode: "LUBTEX", customerName: "LUBTEX", rawDescription: "Nội dung cũ", matchStatus: "UNMATCHED", allocations: [], ...over });
  let store: P[] = [];
  const update = vi.fn();
  const remove = vi.fn();

  beforeEach(() => {
    store = [stored()];
    update.mockReset();
    remove.mockReset();
    Object.assign(db.debtPayment, { update, delete: remove.mockImplementation(({ where }: { where: { id: string } }) => (store = store.filter((p) => p.id !== where.id))) });
    Object.assign(db.debtPayment, { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => store.find((p) => p.id === where.id) ?? null) });
    db.debtPayment.findMany.mockImplementation((async (args: { where: { sourceHash?: { in: string[] }; amount?: { in: number[] } } }) => {
      if (args.where.sourceHash) return store.filter((p) => args.where.sourceHash!.in.includes(p.sourceHash));
      if (args.where.amount) return store.filter((p) => args.where.amount!.in.includes(p.amount));
      return store;
    }) as never);
    db.$transaction.mockImplementation(async (arg: unknown) => (typeof arg === "function" ? arg(db) : Promise.all(arg as unknown[])));
  });

  const sheet = (rows: unknown[][]) => vi.stubGlobal("fetch", vi.fn(async () => sheetResponse(rows)));

  it("chỉ sửa diễn giải -> cập nhật tại chỗ, không gỡ, không ghi thêm", async () => {
    sheet([["", "27/12/2026", "C.LUBTEX", "LUBTEX", "Nội dung mới", "8.640.000"]]);
    const r = await syncPaymentSheet({});
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0].data.rawDescription).toBe("Nội dung mới");
    expect([r.updated.length, r.removals.length, r.newRows.length]).toEqual([1, 0, 0]);
    expect(remove).not.toHaveBeenCalled();
  });

  it("sửa số tiền, chưa xác nhận -> giữ khoản cũ, chưa ghi dòng mới (không ghi 2 lần)", async () => {
    sheet([["", "27/12/2026", "C.LUBTEX", "LUBTEX", "Nội dung cũ", "9.000.000"]]);
    const r = await syncPaymentSheet({});
    expect([r.removals.map((x) => x.id), r.held.map((x) => x.amount), r.newRows]).toEqual([["old"], [9_000_000], []]);
    expect(remove).not.toHaveBeenCalled();
    expect(db.debtPayment.create).not.toHaveBeenCalled();
  });

  it("xác nhận -> gỡ khoản cũ rồi ghi khoản mới", async () => {
    sheet([["", "27/12/2026", "C.LUBTEX", "LUBTEX", "Nội dung cũ", "9.000.000"]]);
    const r = await syncPaymentSheet({ removeIds: ["old"] });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(db.debtPayment.create).toHaveBeenCalledTimes(1);
    expect([r.removals.length, r.held.length, r.newRows.length]).toEqual([0, 0, 1]);
  });

  it("xoá dòng -> chỉ báo; chạy thử kèm removeIds cũng không gỡ", async () => {
    sheet([]);
    const r = await syncPaymentSheet({ dryRun: true, removeIds: ["old"] });
    expect(r.removals.map((x) => x.id)).toEqual(["old"]);
    expect(remove).not.toHaveBeenCalled();
  });
});
