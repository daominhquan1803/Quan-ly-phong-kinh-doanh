import { prisma } from "@hoanggia/db";
import { loadCarePlan } from "./customer-care-plan";
import { listProspects, todayVN } from "./prospect-track-data";
import { RISK_LEVEL_LABEL } from "./customer-risk";
import { getCustomerRiskReport } from "./customer-risk-query";
import { computeDebtStatus, countsAsOverdue, isSeparateCustomer, mondayOfWeek, overdueDays, remainingAmount } from "./debt-status";
import { isOverdue } from "./tasks";
import { formatCurrencyVND } from "./utils";
import { groupWarnings, type Warning } from "./warnings-shared";

const DAY = 86_400_000;
const daysAgo = (d: Date, now: Date) => Math.max(1, Math.ceil((now.getTime() - d.getTime()) / DAY));

async function debtWarnings(now: Date): Promise<Warning[]> {
  const invoices = await prisma.debtInvoice.findMany({
    select: { customerCode: true, customerName: true, salesEmployeeId: true, originalAmount: true, paidAmount: true, dueDate: true, expectedPaymentDate: true },
  });
  const monday = mondayOfWeek(now);
  // Gộp theo (nhân viên, khách): 1 dòng cho mỗi khách.
  const byKey = new Map<string, { userId: string | null; name: string; overdue: number; slipped: number; days: number }>();
  for (const i of invoices) {
    const originalAmount = Number(i.originalAmount);
    const paidAmount = Number(i.paidAmount);
    const remaining = remainingAmount(originalAmount, paidAmount);
    if (remaining <= 0.5) continue;
    const overdue = countsAsOverdue(computeDebtStatus({ dueDate: i.dueDate, originalAmount, paidAmount }, now), i.customerCode);
    const slipped = !!i.expectedPaymentDate && i.expectedPaymentDate < monday && !isSeparateCustomer(i.customerCode);
    if (!overdue && !slipped) continue;
    const key = `${i.salesEmployeeId}|${i.customerCode}`;
    const row = byKey.get(key) ?? { userId: i.salesEmployeeId, name: i.customerName, overdue: 0, slipped: 0, days: 0 };
    if (overdue) {
      row.overdue += remaining;
      row.days = Math.max(row.days, overdueDays(i.dueDate, now) ?? 0);
    }
    if (slipped) row.slipped += remaining;
    byKey.set(key, row);
  }
  return [...byKey.values()].map((r) => ({
    userId: r.userId,
    kind: "debt" as const,
    text: `${r.name}: ${[
      r.overdue ? `quá hạn ${formatCurrencyVND(r.overdue)} (${r.days} ngày)` : "",
      r.slipped ? `trượt hẹn thu ${formatCurrencyVND(r.slipped)}` : "",
    ].filter(Boolean).join(", ")}`,
    href: "/debt",
    weight: Math.max(r.overdue, r.slipped),
  }));
}

async function taskWarnings(now: Date): Promise<Warning[]> {
  const tasks = await prisma.task.findMany({
    where: { dueAt: { lt: now }, status: { notIn: ["APPROVED", "CANCELLED"] } },
    select: { id: true, title: true, status: true, dueAt: true, assigneeId: true },
  });
  return tasks.filter((t) => isOverdue(t, now)).map((t) => ({
    userId: t.assigneeId,
    kind: "task",
    text: `${t.title}, trễ ${daysAgo(t.dueAt, now)} ngày`,
    href: "/giao-viec",
    weight: now.getTime() - t.dueAt.getTime(),
  }));
}

// Khả năng mất = ngừng đặt bất thường so với nhịp của chính khách (lib/customer-risk.ts), hoặc giá trị tháng sụt quá 20%.
async function riskWarnings(): Promise<Warning[]> {
  const { rows, monthDrops } = await getCustomerRiskReport({});
  const silent = rows.filter((r) => r.level === "HIGH" || r.level === "MEDIUM");
  const listed = new Set(silent.map((r) => r.customerName));
  return [
    ...silent.map((r): Warning => ({
      userId: r.employeeId,
      kind: "risk",
      text: `${r.customerName}: ${RISK_LEVEL_LABEL[r.level].toLowerCase()}, ${r.silentDays} ngày chưa đặt (thường ${r.medianGapDays} ngày)`,
      href: "/cham-soc",
      weight: r.totalValue,
    })),
    ...monthDrops.filter((d) => !listed.has(d.customerName)).map((d): Warning => ({
      userId: d.employeeId,
      kind: "risk",
      text: `${d.customerName}: tháng ${d.month} giảm ${d.dropPct}% so tháng ${d.previousMonth} (${formatCurrencyVND(d.previousValue)} còn ${formatCurrencyVND(d.value)})`,
      href: "/cham-soc",
      weight: d.previousValue - d.value,
    })),
  ];
}

// Quá hạn mốc 3/14/30/60 ngày làm việc (cùng cách tính với trang Khách tiềm năng), hoặc đã qua ngày hẹn bước tiếp theo.
async function prospectWarnings(now: Date): Promise<Warning[]> {
  const rows = await listProspects({ user: { id: "", role: "ADMIN" } });
  const today = todayVN(now);
  return rows.flatMap((p): Warning[] => {
    const missed = p.track === "ACTIVE" && !!p.nextDate && p.nextDate < today;
    if (!p.overdue && !missed) return [];
    const reason = p.overdue
      ? `trễ mốc "${p.milestones.find((m) => m.state === "LATE")!.label}" ${p.worstLate} ngày làm việc`
      : `quá hẹn ${p.nextDate!.slice(8, 10)}/${p.nextDate!.slice(5, 7)}: ${p.nextStep ?? "bước tiếp theo"}`;
    return [{ userId: p.assigneeId, kind: "prospect", text: `${p.companyName}: ${reason}`, href: "/khach-tiem-nang", weight: p.worstLate }];
  });
}

async function careWarnings(now: Date): Promise<Warning[]> {
  const plan = await loadCarePlan({}, now);
  const tierWeight = { A: 3000, B: 2000, C: 1000, NGU: 0 };
  return plan.customers.filter((c) => c.overdueDays > 0).map((c) => ({
    userId: c.employeeId,
    kind: "care",
    text: `${c.customerName} (${c.tier === "NGU" ? "ngủ" : `hạng ${c.tier}`}), quá ${c.overdueDays} ngày`,
    href: `/cham-soc?customer=${c.id}`,
    weight: tierWeight[c.tier] + c.overdueDays,
  }));
}

async function defectWarnings(now: Date): Promise<Warning[]> {
  const reports = await prisma.defectReport.findMany({
    where: { respondedAt: null, closedAt: null },
    select: { reportNumber: true, customerName: true, receivedAt: true, createdAt: true, responsibles: { select: { userId: true } } },
  });
  return reports.flatMap((r) => {
    const since = r.receivedAt ?? r.createdAt;
    const users = r.responsibles.length ? r.responsibles.map((x) => x.userId) : [null];
    return users.map((userId): Warning => ({
      userId,
      kind: "defect",
      text: `Biên bản ${r.reportNumber} (${r.customerName ?? "—"}), ${daysAgo(since, now)} ngày chưa phản hồi`,
      href: "/defects",
      weight: now.getTime() - since.getTime(),
    }));
  });
}

/** `onlyUserId`: nhân viên chỉ thấy ô của mình — lọc ở server. */
export async function getWarnings(onlyUserId?: string, now: Date = new Date()) {
  const [lists, users] = await Promise.all([
    Promise.all([debtWarnings(now), taskWarnings(now), careWarnings(now), riskWarnings(), prospectWarnings(now), defectWarnings(now)]),
    prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true, zaloChatId: true }, orderBy: { name: "asc" } }),
  ]);
  const mine = <T>(rows: T[], id: (r: T) => string | null) => (onlyUserId ? rows.filter((r) => id(r) === onlyUserId) : rows);
  return groupWarnings(
    mine(lists.flat(), (w) => w.userId),
    mine(users, (u) => u.id).map((u) => ({ id: u.id, name: u.name, role: u.role, zaloLinked: !!u.zaloChatId }))
  );
}
