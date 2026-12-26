import { prisma, Prisma } from "@hoanggia/db";
import { remainingAmount, computeDebtStatus, overdueDays, countsAsOverdue, isSeparateBadDebt, monthWeekBuckets, type DebtStatus } from "@/lib/debt-status";
import { buildWeekPlan, type InvoiceForPlan } from "@/lib/debt-plan-collection";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface DebtEmployeeTotals {
  employeeId: string;
  employeeName: string;
  invoiceCount: number; // số hoá đơn còn nợ
  totalDebt: number;
  overdueDebt: number;
  badDebt: number;
  noDueDebt: number;
  noScheduleCount: number; // còn nợ nhưng NVKD chưa điền ngày dự kiến thanh toán
  noScheduleAmount: number;
}

export interface DebtOverdueInvoice {
  invoiceNumber: string | null;
  customerCode: string;
  customerName: string;
  employeeName: string;
  dueDate: Date | null;
  daysOverdue: number;
  remaining: number;
  status: DebtStatus;
}

export interface DebtSnapshot {
  totalOriginal: number;
  totalPaid: number;
  totalDebt: number;
  overdueDebt: number;
  badDebt: number;
  /** Phần nợ xấu của khách theo dõi riêng (xem SEPARATE_BAD_DEBT_CUSTOMERS) — nằm trong badDebt, KHÔNG nằm trong overdueDebt. */
  separateBadDebt: number;
  noDueDebt: number; // còn nợ nhưng chưa có hạn thanh toán — không xếp quá hạn được
  noScheduleCount: number;
  noScheduleAmount: number;
  openInvoiceCount: number;
  perEmployee: Map<string, DebtEmployeeTotals>;
  overdueInvoices: DebtOverdueInvoice[];
}

/**
 * Công nợ tại 1 thời điểm — dùng chung cho /api/debt/summary và báo cáo tuần/tháng để 2 nơi luôn
 * cùng 1 cách tính. `asOfDate` = xem công nợ CHỐT CUỐI NGÀY đó (null = hiện tại): chỉ tính hoá
 * đơn có chứng từ tới ngày này; "đã thu" = phần nhập thẳng từ file Công nợ gốc (paidAmount trừ
 * tổng allocation, coi như thu từ trước mọi mốc) + tiền về THẬT có ngày <= asOfDate; quá hạn so
 * với 00:00 ngày kế tiếp (hoá đơn hạn đúng ngày chọn mà chưa thu tính quá hạn 1 ngày — anh Quân
 * xác nhận 05/10/2026).
 */
export async function getDebtSnapshot(opts: {
  where: Prisma.DebtInvoiceWhereInput;
  asOfDate: Date | null;
  withOverdueInvoices?: boolean;
}): Promise<DebtSnapshot> {
  const { where, asOfDate } = opts;
  const overdueRefDate = asOfDate ? new Date(asOfDate.getTime() + DAY_MS) : undefined;

  const invoices = await prisma.debtInvoice.findMany({
    where,
    select: {
      id: true,
      invoiceNumber: true,
      customerCode: true,
      customerName: true,
      invoiceDate: true,
      originalAmount: true,
      paidAmount: true,
      dueDate: true,
      expectedPaymentDate: true,
      salesEmployeeId: true,
      salesEmployee: { select: { name: true } },
    },
  });

  let paidAsOfByInvoice: Map<string, number> | null = null;
  if (asOfDate) {
    const allocs = await prisma.debtPaymentAllocation.findMany({
      where: { invoiceId: { in: invoices.map((i) => i.id) } },
      select: { invoiceId: true, amount: true, payment: { select: { paymentDate: true } } },
    });
    const allAlloc = new Map<string, number>();
    const allocAsOf = new Map<string, number>();
    for (const a of allocs) {
      const amt = Number(a.amount);
      allAlloc.set(a.invoiceId, (allAlloc.get(a.invoiceId) ?? 0) + amt);
      const d = a.payment.paymentDate;
      if (d && d <= asOfDate) allocAsOf.set(a.invoiceId, (allocAsOf.get(a.invoiceId) ?? 0) + amt);
    }
    paidAsOfByInvoice = new Map();
    for (const inv of invoices) {
      const untracked = Math.max(0, Number(inv.paidAmount) - (allAlloc.get(inv.id) ?? 0));
      paidAsOfByInvoice.set(inv.id, untracked + (allocAsOf.get(inv.id) ?? 0));
    }
  }

  const snap: DebtSnapshot = {
    totalOriginal: 0,
    totalPaid: 0,
    totalDebt: 0,
    overdueDebt: 0,
    badDebt: 0,
    separateBadDebt: 0,
    noDueDebt: 0,
    noScheduleCount: 0,
    noScheduleAmount: 0,
    openInvoiceCount: 0,
    perEmployee: new Map(),
    overdueInvoices: [],
  };

  for (const inv of invoices) {
    // Hoá đơn chưa phát sinh tại asOfDate bị bỏ; không rõ ngày chứng từ thì vẫn tính.
    if (asOfDate && inv.invoiceDate && inv.invoiceDate > asOfDate) continue;

    const original = Number(inv.originalAmount);
    const paid = asOfDate ? paidAsOfByInvoice!.get(inv.id) ?? 0 : Number(inv.paidAmount);
    const remaining = remainingAmount(original, paid);
    const status = computeDebtStatus({ dueDate: inv.dueDate, originalAmount: original, paidAmount: paid }, overdueRefDate);
    const isOverdue = countsAsOverdue(status, inv.customerCode);
    const noSchedule = status !== "PAID" && !inv.expectedPaymentDate;

    snap.totalOriginal += original;
    snap.totalPaid += paid;
    snap.totalDebt += remaining;
    if (isOverdue) snap.overdueDebt += remaining;
    if (status === "BAD_DEBT") snap.badDebt += remaining;
    if (isSeparateBadDebt(status, inv.customerCode)) snap.separateBadDebt += remaining;
    if (status === "NO_DUE_DATE") snap.noDueDebt += remaining;
    if (remaining > 0) snap.openInvoiceCount++;
    if (noSchedule && remaining > 0) {
      snap.noScheduleCount++;
      snap.noScheduleAmount += remaining;
    }

    if (inv.salesEmployeeId) {
      const e = snap.perEmployee.get(inv.salesEmployeeId) ?? {
        employeeId: inv.salesEmployeeId,
        employeeName: inv.salesEmployee?.name ?? "—",
        invoiceCount: 0,
        totalDebt: 0,
        overdueDebt: 0,
        badDebt: 0,
        noDueDebt: 0,
        noScheduleCount: 0,
        noScheduleAmount: 0,
      };
      e.totalDebt += remaining;
      if (remaining > 0) e.invoiceCount++;
      if (isOverdue) e.overdueDebt += remaining;
      if (status === "BAD_DEBT") e.badDebt += remaining;
      if (status === "NO_DUE_DATE") e.noDueDebt += remaining;
      if (noSchedule && remaining > 0) {
        e.noScheduleCount++;
        e.noScheduleAmount += remaining;
      }
      snap.perEmployee.set(inv.salesEmployeeId, e);
    }

    if (opts.withOverdueInvoices && isOverdue && remaining > 0) {
      snap.overdueInvoices.push({
        invoiceNumber: inv.invoiceNumber,
        customerCode: inv.customerCode,
        customerName: inv.customerName,
        employeeName: inv.salesEmployee?.name ?? "(Chưa gán)",
        dueDate: inv.dueDate,
        daysOverdue: overdueDays(inv.dueDate, overdueRefDate) ?? 0,
        remaining,
        status,
      });
    }
  }

  snap.overdueInvoices.sort((a, b) => b.daysOverdue - a.daysOverdue);
  return snap;
}

export interface CollectionBucket {
  start: Date;
  /** Loại trừ. */
  end: Date;
}

export interface CollectionPlanRow {
  planned: number[]; // theo từng bucket
  collected: number[];
}

/**
 * Kế hoạch thu vs đã thu theo từng nhân viên cho trang Báo cáo — CÙNG luật với trang Công nợ (buildWeekPlan). Mỗi bucket lấy
 * các tuần kế hoạch bắt đầu trong bucket (tuần vắt 2 tháng = cộng 2 tuần của 2 tháng). Khoá "" = hoá đơn chưa gán NVKD.
 *  - "month": như số CẢ THÁNG (kế hoạch gốc; đã thu = thực hiện + về sớm), cộng các tuần ra đúng số tháng.
 *  - "week": như thẻ tuần (kế hoạch đã cuốn chiếu; đã thu = thực hiện).
 */
export async function getCollectionPlan(
  where: Prisma.DebtInvoiceWhereInput,
  buckets: CollectionBucket[],
  mode: "month" | "week"
): Promise<Map<string, CollectionPlanRow>> {
  const invoices = await prisma.debtInvoice.findMany({
    where,
    select: {
      originalAmount: true,
      paidAmount: true,
      expectedPaymentDate: true,
      dueDate: true,
      salesEmployeeId: true,
      allocations: { select: { amount: true, payment: { select: { paymentDate: true } } } },
    },
  });
  const byEmployee = new Map<string, InvoiceForPlan[]>();
  for (const inv of invoices) {
    const key = inv.salesEmployeeId ?? "";
    const list = byEmployee.get(key) ?? [];
    list.push({
      originalAmount: Number(inv.originalAmount),
      paidAmount: Number(inv.paidAmount),
      expectedPaymentDate: inv.expectedPaymentDate,
      dueDate: inv.dueDate,
      allocations: inv.allocations.map((a) => ({ amount: Number(a.amount), paymentDate: a.payment.paymentDate })),
    });
    byEmployee.set(key, list);
  }

  const months = new Map<string, Date>();
  for (const b of buckets) {
    for (const d of [b.start, new Date(b.end.getTime() - 1)]) months.set(`${d.getFullYear()}-${d.getMonth()}`, d);
  }

  const result = new Map<string, CollectionPlanRow>();
  for (const [key, list] of byEmployee) {
    const row = { planned: buckets.map(() => 0), collected: buckets.map(() => 0) };
    for (const month of months.values()) {
      const weeks = monthWeekBuckets(month.getFullYear(), month.getMonth() + 1);
      buildWeekPlan(weeks, list).forEach((w, n) => {
        const i = buckets.findIndex((b) => weeks[n].start >= b.start && weeks[n].start < b.end);
        if (i < 0) return;
        row.planned[i] += mode === "month" ? w.plannedOriginal : w.planned;
        row.collected[i] += mode === "month" ? w.collected + w.early : w.collected;
      });
    }
    result.set(key, row);
  }
  return result;
}
