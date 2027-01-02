import { prisma } from "@hoanggia/db";
import { getKpiMonthlyReport, type KpiMonthlyReportRow } from "./kpi-metrics";
import { getMonthWeekRanges, getWeekPlanReport } from "./week-plan";
import { evaluateCare, loadCarePlan, monthRangeVN } from "./customer-care-plan";
import { vnDayStart, workingDeadline } from "./admin-kpi";
import { buildWeekPlan } from "./debt-plan-collection";
import { computeDebtStatus, countsAsOverdue, remainingAmount } from "./debt-status";
import { monthRange } from "./dashboard-metrics";

/**
 * KPI Trưởng phòng kinh doanh (anh Quân chốt 17/12/2026) — để đánh giá và báo cáo giám đốc.
 *
 * THÁNG (100đ): DS cả phòng/kế hoạch 25 (thưởng vượt 110% như NVKD) · DS khách trưởng phòng tự bán/chỉ tiêu riêng 15 ·
 * KPI NVKD (điểm TB 5 + tỉ lệ đạt từ B 5) 10 · khách mới cả phòng 10 · công nợ phòng (quá hạn 7,5 + thu hồi 7,5) 15 ·
 * chăm sóc khách 10 · điều hành (việc chờ duyệt xử lý trong 2 ngày làm việc 5 + việc đã giao nộp đúng hạn 5) 10 ·
 * hàng lỗi/khiếu nại của phòng 5 (mỗi biên bản trừ 1).
 * TUẦN (5 mục × 20đ): công tác · tiền về theo kế hoạch thu · khách mới 10 + báo giá 10 · chăm sóc đúng hạn · việc chờ duyệt.
 * ≥ 80 → 2đ, 60–79 → 1đ. Điểm tuần KHÔNG cộng vào tháng (bảng tháng đã đủ 100đ).
 * Không có dữ liệu để đo (null) = đủ điểm; mục có chỉ tiêu mà chưa nhập chỉ tiêu = 0.
 */

const DAY = 86_400_000;
const round1 = (n: number) => Math.round(n * 10) / 10;
const ratio = (actual: number, target: number) => (target > 0 ? actual / target : null);
const capped = (r: number | null, max: number) => (r === null ? 0 : round1(Math.max(0, Math.min(1, r)) * max));
/** Mục đo tỉ lệ %: không có gì để đo = đủ điểm. */
export const pctScore = (pct: number | null, max: number) => (pct === null ? max : round1((pct / 100) * max));
const pctText = (pct: number | null) => (pct === null ? "không phát sinh" : `${round1(pct)}%`);
const money = (n: number) => `${Math.round(n).toLocaleString("vi-VN")} đ`;

/** Doanh số phòng: đạt % × 25, từ 110% cứ vượt thêm 5% được +1đ (cùng cách tính KPI NVKD). */
export function deptSalesScore(actual: number, target: number): number {
  const pct = ratio(actual, target);
  if (pct === null) return 0;
  const bonus = pct >= 1.1 ? Math.floor(Math.round((pct - 1) * 1000) / 10 / 5) : 0;
  return round1(Math.max(0, Math.min(1, pct)) * 25 + bonus);
}

export interface Approval { submittedAt: Date; decidedAt: Date | null }

/** % việc chờ duyệt được xử lý trong 2 ngày làm việc. Việc chưa tới hạn và chưa xử lý thì chưa tính. */
export function approvalPct(rows: Approval[], now: Date) {
  let total = 0;
  let onTime = 0;
  for (const r of rows) {
    const deadline = workingDeadline(r.submittedAt, 2);
    if (!r.decidedAt && now < deadline) continue;
    total++;
    if (r.decidedAt && r.decidedAt < deadline) onTime++;
  }
  return { total, onTime, pct: total ? (onTime / total) * 100 : null };
}

const debtBand = (pct: number) => (pct < 15 ? 10 : pct < 25 ? 8 : pct < 31 ? 6 : 3); // cùng bậc với KPI NVKD

const gradeOf = (t: number) => (t >= 90 ? "A - Xuất sắc" : t >= 80 ? "B - Tốt" : t >= 70 ? "C - Khá" : t >= 60 ? "D - Đạt" : "F - Chưa đạt");

export const findHead = () =>
  prisma.user.findFirst({
    where: { role: "ADMIN", accessLevel: "FULL", active: true, amisEmployeeCode: { not: null }, includeInSalesStats: true },
    select: { id: true, name: true },
  });

/** Các việc phải chờ trưởng phòng duyệt, gửi lên trong khoảng [start, end): công tác của NVKD, lý do giao trễ, việc đã giao. */
async function loadApprovals(headId: string, start: Date, end: Date): Promise<Approval[]> {
  const [trips, reasons, tasks] = await Promise.all([
    prisma.businessTripRequest.findMany({
      where: { employeeId: { not: headId }, OR: [{ createdAt: { gte: start, lt: end } }, { reportedAt: { gte: start, lt: end } }] },
      select: { status: true, createdAt: true, reportedAt: true, approvedAt: true, updatedAt: true },
    }),
    prisma.deliveryDelayReason.findMany({ where: { createdAt: { gte: start, lt: end } }, select: { createdAt: true, reviewedAt: true } }),
    prisma.task.findMany({
      where: { createdById: headId, assigneeId: { not: headId }, submittedAt: { gte: start, lt: end } },
      select: { status: true, submittedAt: true, approvedAt: true, updatedAt: true },
    }),
  ]);
  const inRange = (d: Date) => d >= start && d < end;
  return [
    ...trips
      .map((t) => {
        // Đã nộp báo cáo sau chuyến đi thì tính từ lúc nộp; duyệt đăng ký thì tính từ lúc tạo.
        const report = t.reportedAt && (!t.approvedAt || t.reportedAt <= t.approvedAt) ? t.reportedAt : null;
        const pending = t.status === "PENDING" || t.status === "REPORTED";
        return { submittedAt: report ?? t.createdAt, decidedAt: pending ? null : (t.approvedAt ?? t.updatedAt) };
      })
      .filter((a) => inRange(a.submittedAt)),
    ...reasons.map((r) => ({ submittedAt: r.createdAt, decidedAt: r.reviewedAt })),
    ...tasks.map((t) => ({ submittedAt: t.submittedAt!, decidedAt: t.status === "SUBMITTED" ? null : (t.approvedAt ?? t.updatedAt) })),
  ];
}

async function deptDebt(employeeIds: string[]) {
  const invoices = await prisma.debtInvoice.findMany({
    where: { salesEmployeeId: { in: employeeIds } },
    select: {
      id: true, originalAmount: true, paidAmount: true, dueDate: true, expectedPaymentDate: true, customerCode: true,
      allocations: { select: { amount: true, payment: { select: { paymentDate: true } } } },
    },
  });
  let original = 0, paid = 0, debt = 0, overdue = 0;
  for (const i of invoices) {
    const o = Number(i.originalAmount), p = Number(i.paidAmount), rest = remainingAmount(o, p);
    original += o;
    paid += p;
    debt += rest;
    if (countsAsOverdue(computeDebtStatus({ dueDate: i.dueDate, originalAmount: o, paidAmount: p }), i.customerCode)) overdue += rest;
  }
  return {
    invoices,
    overduePct: debt > 0 ? (overdue / debt) * 100 : null,
    collectionPct: original > 0 ? (paid / original) * 100 : null,
  };
}

export interface HeadItem { key: string; label: string; detail: string; score: number; max: number }

export async function getHeadWeeks(year: number, month: number, head: { id: string }, employeeIds: string[], now: Date) {
  const ranges = getMonthWeekRanges(year, month);
  const [{ invoices }, carePlan] = await Promise.all([deptDebt(employeeIds), loadCarePlan({}, now)]);
  const plan = buildWeekPlan(
    ranges,
    invoices.map((i) => ({
      id: i.id,
      originalAmount: Number(i.originalAmount),
      paidAmount: Number(i.paidAmount),
      expectedPaymentDate: i.expectedPaymentDate,
      dueDate: i.dueDate,
      allocations: i.allocations.map((a) => ({ amount: Number(a.amount), paymentDate: a.payment.paymentDate })),
    })),
    now
  );

  return Promise.all(
    ranges.map(async (r, idx) => {
      const start = vnDayStart(r.start);
      const end = new Date(vnDayStart(r.end).getTime() + DAY);
      const label = `Tuần ${r.weekIndex}`;
      if (now < start) return { weekIndex: r.weekIndex, label, started: false, items: [] as HeadItem[], score: 0, weekPoint: 0 };

      const [report, care, approvals] = await Promise.all([
        getWeekPlanReport(r.start),
        evaluateCare({ from: start.getTime(), to: vnDayStart(r.end).getTime() }, {}, now, carePlan),
        loadApprovals(head.id, start, end),
      ]);
      const trip = report.rows.find((x) => x.employeeId === head.id)?.metrics.BUSINESS_TRIP;
      const sum = (m: "NEW_CUSTOMER_SALE" | "NEW_QUOTE", k: "actual" | "target") => report.rows.reduce((s, x) => s + x.metrics[m][k], 0);
      const newA = sum("NEW_CUSTOMER_SALE", "actual"), newT = sum("NEW_CUSTOMER_SALE", "target");
      const quoteA = sum("NEW_QUOTE", "actual"), quoteT = sum("NEW_QUOTE", "target");
      const { planned, collected } = plan[idx];
      const moneyPct = planned > 0 ? Math.min(100, (collected / planned) * 100) : null;
      const onTime = care.map((c) => c.onTimePct).filter((x): x is number => x !== null);
      const carePct = onTime.length ? onTime.reduce((s, x) => s + x, 0) / onTime.length : null;
      const ap = approvalPct(approvals, now);

      const items: HeadItem[] = [
        { key: "trip", label: "Công tác", detail: trip?.target ? `${trip.actual}/${trip.target} buổi` : "Chưa nhập chỉ tiêu công tác tuần", score: capped(ratio(trip?.actual ?? 0, trip?.target ?? 0), 20), max: 20 },
        { key: "money", label: "Tiền về theo kế hoạch thu", detail: planned > 0 ? `${money(collected)} / ${money(planned)}` : "Không có kế hoạch thu", score: pctScore(moneyPct, 20), max: 20 },
        { key: "newQuote", label: "Khách mới và báo giá của phòng", detail: `Khách mới ${newA}/${newT} · báo giá ${quoteA}/${quoteT}`, score: round1(capped(ratio(newA, newT), 10) + capped(ratio(quoteA, quoteT), 10)), max: 20 },
        { key: "care", label: "Chăm sóc khách đúng hạn", detail: pctText(carePct), score: pctScore(carePct, 20), max: 20 },
        { key: "approval", label: "Việc chờ duyệt xử lý trong 2 ngày làm việc", detail: ap.total ? `${ap.onTime}/${ap.total} việc` : "Không có việc chờ", score: pctScore(ap.pct, 20), max: 20 },
      ];
      const score = round1(items.reduce((s, i) => s + i.score, 0));
      return { weekIndex: r.weekIndex, label, started: true, items, score, weekPoint: score >= 80 ? 2 : score >= 60 ? 1 : 0 };
    })
  );
}

export async function getHeadKpi(year: number, month: number, sales?: KpiMonthlyReportRow[], now: Date = new Date()) {
  const head = await findHead();
  if (!head) return null;
  const rows = sales ?? (await getKpiMonthlyReport(year, month));
  const empIds = rows.map((r) => r.employeeId);
  const { start, end } = monthRange(year, month);

  const [salesUsers, debt, care, approvals, givenTasks, defects, weeks] = await Promise.all([
    prisma.user.findMany({ where: { role: "SALES", id: { in: empIds } }, select: { id: true } }),
    deptDebt(empIds),
    evaluateCare(monthRangeVN(year, month), {}, now),
    loadApprovals(head.id, start, end),
    prisma.task.findMany({
      where: { createdById: head.id, assigneeId: { not: head.id }, status: { not: "CANCELLED" }, dueAt: { gte: start, lt: end, lte: now } },
      select: { dueAt: true, submittedAt: true },
    }),
    prisma.defectReport.count({ where: { reportDate: { gte: start, lt: end }, otherResponsible: null } }),
    getHeadWeeks(year, month, head, empIds, now),
  ]);

  const salesIds = new Set(salesUsers.map((u) => u.id));
  const staff = rows.filter((r) => salesIds.has(r.employeeId));
  const own = rows.find((r) => r.employeeId === head.id);
  const total = (k: "targetRevenue" | "actualRevenue") => rows.reduce((s, r) => s + r[k], 0);
  const target = total("targetRevenue"), actual = total("actualRevenue");
  const avg = staff.length ? staff.reduce((s, r) => s + Math.min(100, r.totalScore), 0) / staff.length : null;
  const goodCount = staff.filter((r) => r.totalScore >= 80).length;
  const newT = rows.reduce((s, r) => s + (r.targetNewCustomers ?? 0), 0);
  const newA = rows.reduce((s, r) => s + (r.actualNewCustomers ?? 0), 0);
  const careScore = care.length ? care.reduce((s, c) => s + c.score, 0) / care.length : null; // thang 10
  const ap = approvalPct(approvals, now);
  const taskOk = givenTasks.filter((t) => t.submittedAt && t.submittedAt <= t.dueAt).length;
  const taskPct = givenTasks.length ? (taskOk / givenTasks.length) * 100 : null;

  const items: HeadItem[] = [
    { key: "deptSales", label: "Doanh số cả phòng so với kế hoạch", detail: `${money(actual)} / ${money(target)}`, score: deptSalesScore(actual, target), max: 25 },
    { key: "ownSales", label: "Doanh số khách trưởng phòng trực tiếp bán", detail: `${money(own?.actualRevenue ?? 0)} / ${money(own?.targetRevenue ?? 0)}`, score: capped(ratio(own?.actualRevenue ?? 0, own?.targetRevenue ?? 0), 15), max: 15 },
    { key: "staff", label: "KPI của NVKD", detail: avg === null ? "Không có NVKD" : `Điểm TB ${round1(avg)} · ${goodCount}/${staff.length} đạt từ B`, score: avg === null ? 0 : round1((avg / 100) * 5 + (goodCount / staff.length) * 5), max: 10 },
    { key: "newCustomers", label: "Khách mới bán được của cả phòng", detail: newT ? `${newA}/${newT} khách` : "Chưa nhập chỉ tiêu khách mới", score: capped(ratio(newA, newT), 10), max: 10 },
    {
      key: "debt",
      label: "Công nợ của phòng (quá hạn, thu hồi)",
      detail: `Quá hạn ${pctText(debt.overduePct)} · thu hồi ${pctText(debt.collectionPct)}`,
      score: round1((debt.overduePct === null ? 7.5 : debtBand(debt.overduePct) * 0.75) + pctScore(debt.collectionPct, 7.5)),
      max: 15,
    },
    { key: "care", label: "Chăm sóc khách của phòng", detail: careScore === null ? "không phát sinh" : `Điểm chăm sóc TB ${round1(careScore)}/10`, score: careScore === null ? 10 : round1(careScore), max: 10 },
    {
      key: "manage",
      label: "Điều hành: duyệt trong 2 ngày, việc giao đúng hạn",
      detail: `Duyệt ${ap.onTime}/${ap.total} · việc giao đúng hạn ${taskOk}/${givenTasks.length}`,
      score: round1(pctScore(ap.pct, 5) + pctScore(taskPct, 5)),
      max: 10,
    },
    { key: "quality", label: "Hàng lỗi và khiếu nại của phòng", detail: `${defects} biên bản (mỗi biên bản trừ 1đ)`, score: Math.max(0, 5 - defects), max: 5 },
  ];
  const sum = round1(items.reduce((s, i) => s + i.score, 0));

  return {
    year,
    month,
    headName: head.name,
    items,
    total: sum,
    gradeLabel: gradeOf(sum),
    weeks,
    staff: staff.map((r) => ({ name: r.employeeName, total: r.totalScore, grade: r.grade })),
    risks: {
      overdueCareA: care.reduce((s, c) => s + c.overdueA, 0),
      overdueDebtPct: debt.overduePct === null ? null : round1(debt.overduePct),
      defects,
    },
  };
}

export type HeadKpi = NonNullable<Awaited<ReturnType<typeof getHeadKpi>>>;
