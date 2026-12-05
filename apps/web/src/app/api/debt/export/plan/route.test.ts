import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import ExcelJS from "exceljs";

const { findInvoices, findAllocations } = vi.hoisted(() => ({ findInvoices: vi.fn(), findAllocations: vi.fn() }));

vi.mock("@hoanggia/db", () => ({
  Prisma: {},
  prisma: { debtInvoice: { findMany: findInvoices }, debtPaymentAllocation: { findMany: findAllocations } },
}));
vi.mock("@/lib/rbac", () => ({
  requireSession: async () => ({ user: { id: "u1", role: "ADMIN" } }),
  scopeByOwner: () => ({}),
  UnauthorizedError: class extends Error {},
}));

import { GET } from "./route";

const invoice = (id: string, originalAmount: number, paidAmount: number, expectedPaymentDate: Date) => ({
  id,
  customerCode: id,
  customerName: id,
  invoiceNumber: id,
  invoiceDate: new Date(2026, 9, 1),
  dueDate: new Date(2026, 10, 15),
  originalAmount,
  paidAmount,
  expectedPaymentDate,
  salesEmployee: { name: "NV" },
});

describe("GET /api/debt/export/plan", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 5));
  });
  afterEach(() => vi.useRealTimers());

  it("đưa hoá đơn hẹn tháng 11 còn nợ vào kế hoạch tuần 1 tháng 12, chỉ phần còn lại", async () => {
    // A: hẹn 20/11, đã thu 30 từ tháng trước, còn 70. B: hẹn tuần 2, tiền về sớm 20 ở tuần 1.
    findInvoices.mockResolvedValue([invoice("A", 100, 30, new Date(2026, 10, 20)), invoice("B", 50, 20, new Date(2026, 11, 8))]);
    findAllocations.mockResolvedValue([{ invoiceId: "B", amount: 20, payment: { paymentDate: new Date(2026, 11, 2) } }]);

    const res = await GET(new NextRequest("http://x/api/debt/export/plan?year=2026&month=12"));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());

    const detail = wb.getWorksheet("KẾ HOẠCH THU")!;
    expect(detail.getCell("M4").value).toBe(70); // A: kế hoạch tuần 1
    expect(detail.getCell("M2").value).toBe(70);
    expect(detail.getCell("O5").value).toBe(30); // B: tuần 2 đã trừ phần về sớm
    expect(detail.getCell("N5").value).toBe(20); // tiền về thật vẫn hiện

    const summary = wb.getWorksheet("Tổng kết")!;
    let week1: unknown[] = [];
    summary.eachRow((row) => {
      if (String(row.getCell(2).value).startsWith("Tuần 1")) week1 = [3, 4, 6, 7].map((c) => row.getCell(c).value);
    });
    expect(week1).toEqual([70, 0, 20, 0]); // kế hoạch, đã thu, về sớm, ngoài kế hoạch
  });
});
