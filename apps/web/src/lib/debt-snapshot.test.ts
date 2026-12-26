import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ invoices: vi.fn(), allocs: vi.fn() }));
vi.mock("@hoanggia/db", () => ({
  prisma: {
    debtInvoice: { findMany: h.invoices },
    debtPaymentAllocation: { findMany: h.allocs },
  },
}));

import { getDebtSnapshot, getCollectionPlan } from "./debt-snapshot";

// Ngày lưu = 0h giờ VN quy ra UTC.
const vn = (ymd: string) => new Date(`${ymd}T00:00:00+07:00`);
const inv = (o: Partial<Record<string, unknown>>) => ({
  id: "i1",
  invoiceNumber: "HD1",
  customerCode: "KH1",
  customerName: "Khách 1",
  invoiceDate: vn("2026-08-01"),
  originalAmount: 1000,
  paidAmount: 0,
  dueDate: vn("2026-09-30"),
  expectedPaymentDate: null,
  salesEmployeeId: "u1",
  salesEmployee: { name: "Tùng" },
  ...o,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.allocs.mockResolvedValue([]);
});

describe("getDebtSnapshot", () => {
  it("xem hiện tại: dùng paidAmount; quá hạn + chưa có lịch thanh toán được đếm đúng", async () => {
    h.invoices.mockResolvedValue([
      inv({ id: "a", dueDate: vn("2020-01-01"), originalAmount: 1000, paidAmount: 400 }),
      inv({ id: "b", dueDate: null, originalAmount: 500, expectedPaymentDate: vn("2026-10-20") }),
      inv({ id: "c", dueDate: vn("2020-01-01"), originalAmount: 200, paidAmount: 200 }),
    ]);
    const s = await getDebtSnapshot({ where: {}, asOfDate: null });
    expect(s.totalDebt).toBe(1100); // 600 + 500 + 0
    expect(s.overdueDebt).toBe(600);
    expect(s.noDueDebt).toBe(500);
    expect(s.openInvoiceCount).toBe(2);
    expect(s.noScheduleCount).toBe(1); // a còn nợ + không có ngày dự kiến; c đã trả đủ không tính
    expect(s.noScheduleAmount).toBe(600);
    expect(s.perEmployee.get("u1")!.overdueDebt).toBe(600);
  });

  it("nợ xấu của khách theo dõi riêng (LOGISTIC-SC, SUA-TH): vẫn là nợ xấu + tổng công nợ, KHÔNG tính quá hạn; hoá đơn chưa tới mức nợ xấu vẫn quá hạn", async () => {
    h.invoices.mockResolvedValue([
      inv({ id: "a", customerCode: "LOGISTIC-SC", dueDate: vn("2021-05-21"), originalAmount: 700 }), // nợ xấu, theo dõi riêng
      inv({ id: "b", customerCode: "sua-th", dueDate: vn("2021-10-07"), originalAmount: 300 }), // nợ xấu, theo dõi riêng (chữ thường)
      inv({ id: "c", customerCode: "KH-KHAC", dueDate: vn("2021-01-01"), originalAmount: 100 }), // nợ xấu khách thường
      inv({ id: "d", customerCode: "LOGISTIC-SC", dueDate: new Date(Date.now() - 30 * 86_400_000), originalAmount: 50 }), // quá hạn 30 ngày
    ]);
    const s = await getDebtSnapshot({ where: {}, asOfDate: null, withOverdueInvoices: true });
    expect(s.totalDebt).toBe(1150);
    expect(s.badDebt).toBe(1100);
    expect(s.separateBadDebt).toBe(1000);
    expect(s.overdueDebt).toBe(150); // c (100) + d (50)
    expect(s.perEmployee.get("u1")!.overdueDebt).toBe(150);
    expect(s.perEmployee.get("u1")!.badDebt).toBe(1100);
    expect(s.overdueInvoices.map((i) => i.invoiceNumber).length).toBe(2);
  });

  it("xem tại 30/09 chốt cuối ngày: hạn đúng 30/09 mà chưa thu = quá hạn", async () => {
    h.invoices.mockResolvedValue([inv({ dueDate: vn("2026-09-30"), originalAmount: 1000 })]);
    const s = await getDebtSnapshot({ where: {}, asOfDate: vn("2026-09-30") });
    expect(s.overdueDebt).toBe(1000);
  });

  it("xem tại ngày: bỏ hoá đơn chứng từ sau ngày xem; đã thu = phần file gốc + tiền về có ngày <= ngày xem", async () => {
    h.invoices.mockResolvedValue([
      inv({ id: "late", invoiceDate: vn("2026-10-02"), originalAmount: 999 }),
      inv({ id: "x", originalAmount: 1000, paidAmount: 700 }), // 700 = 200 file gốc + 300 trước + 200 sau ngày xem
    ]);
    h.allocs.mockResolvedValue([
      { invoiceId: "x", amount: 300, payment: { paymentDate: vn("2026-09-15") } },
      { invoiceId: "x", amount: 200, payment: { paymentDate: vn("2026-10-01") } },
    ]);
    const s = await getDebtSnapshot({ where: {}, asOfDate: vn("2026-09-30") });
    expect(s.totalOriginal).toBe(1000);
    expect(s.totalPaid).toBe(500); // 200 (không có allocation) + 300
    expect(s.totalDebt).toBe(500);
  });

  it("withOverdueInvoices: liệt kê hoá đơn quá hạn, nhiều ngày quá hạn nhất đứng trước", async () => {
    h.invoices.mockResolvedValue([
      inv({ id: "a", invoiceNumber: "A", dueDate: vn("2026-09-20") }),
      inv({ id: "b", invoiceNumber: "B", dueDate: vn("2026-08-01") }),
      inv({ id: "c", invoiceNumber: "C", dueDate: vn("2099-01-01") }),
    ]);
    const s = await getDebtSnapshot({ where: {}, asOfDate: null, withOverdueInvoices: true });
    expect(s.overdueInvoices.map((i) => i.invoiceNumber)).toEqual(["B", "A"]);
    const empty = await getDebtSnapshot({ where: {}, asOfDate: null });
    expect(empty.overdueInvoices).toEqual([]);
  });
});

describe("getCollectionPlan", () => {
  const row = (o: Record<string, unknown>) => ({ originalAmount: 1000, paidAmount: 0, expectedPaymentDate: null, dueDate: null, salesEmployeeId: "u1", allocations: [], ...o });
  const paid = (amount: number, ymd: string) => ({ amount, payment: { paymentDate: vn(ymd) } });

  it("cùng luật trang Công nợ: chỉ phần còn lại, tiền ngoài kế hoạch không tính vào % đạt", async () => {
    h.invoices.mockResolvedValue([
      // đã thu 400 từ tháng trước -> kế hoạch 600
      row({ paidAmount: 1000, expectedPaymentDate: vn("2026-11-10"), allocations: [paid(400, "2026-10-20"), paid(600, "2026-11-10")] }),
      // hẹn tháng 12 nhưng trả trong tháng 11 -> ngoài kế hoạch
      row({ paidAmount: 5000, originalAmount: 5000, expectedPaymentDate: vn("2026-12-10"), allocations: [paid(5000, "2026-11-10")] }),
    ]);
    const plan = await getCollectionPlan({}, [{ start: vn("2026-11-01"), end: vn("2026-12-01") }], "month");
    expect(plan.get("u1")).toEqual({ planned: [600], collected: [600] });
  });

  it("báo cáo tuần: khoản trượt tuần trước được đẩy sang như thẻ tuần", async () => {
    h.invoices.mockResolvedValue([row({ expectedPaymentDate: vn("2026-11-03") })]);
    const plan = await getCollectionPlan({}, [{ start: vn("2026-11-09"), end: vn("2026-11-16") }], "week");
    expect(plan.get("u1")).toEqual({ planned: [1000], collected: [0] });
  });
});
