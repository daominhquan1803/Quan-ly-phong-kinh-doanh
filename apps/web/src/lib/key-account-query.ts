import { prisma, normalizeCustomerCode } from "@hoanggia/db";
import { loadAliases, VISIBLE_CUSTOMER } from "./customer-merge";
import { companyKey } from "./lead-care";
import { COUNTED_LOG } from "./customer-care";
import { similarity } from "./text-normalize";
import { buildMatcher, goalProgress, type Line } from "./purchase-items";
import { COUNTED_ANY_STOP_WHERE } from "./business-trip-report";
import { cycleOverdue, defaultContactCycle, keyAlerts } from "./key-account";
import { computeDebtStatus, countsAsOverdue, remainingAmount } from "./debt-status";

const DAY = 86_400_000;

async function matcherAndAccounts() {
  const [customers, links, accounts] = await Promise.all([
    prisma.customer.findMany({ where: VISIBLE_CUSTOMER, select: { id: true, customerCode: true, customerName: true } }),
    prisma.keyPurchaseAlias.findMany({ select: { accountKey: true, customerId: true } }),
    prisma.purchaseLine.groupBy({ by: ["accountName", "accountCode"], _count: { _all: true }, _sum: { value: true } }),
  ]);
  const keys = new Map(customers.map((c) => [c.id, { id: c.id, codes: [normalizeCustomerCode(c.customerCode)], names: [c.customerName] }]));
  for (const a of await loadAliases()) {
    const k = keys.get(a.primaryId);
    if (k) {
      k.codes.push(a.code);
      k.names.push(a.name);
    }
  }
  return { match: buildMatcher([...keys.values()], links), accounts };
}

export async function loadPurchases(customerIds: string[]): Promise<Map<string, Line[]>> {
  const out = new Map<string, Line[]>(customerIds.map((id) => [id, []]));
  if (!customerIds.length) return out;
  const { match, accounts } = await matcherAndAccounts();
  const wanted = accounts.filter((a) => out.has(match(a) ?? ""));
  if (!wanted.length) return out;
  const rows = await prisma.purchaseLine.findMany({
    where: { OR: wanted.map((a) => ({ accountName: a.accountName, accountCode: a.accountCode })) },
    orderBy: { orderDate: "asc" },
  });
  for (const r of rows) {
    out.get(match(r)!)!.push({ amisOrderId: r.amisOrderId, orderDate: r.orderDate, itemCode: r.itemCode, itemName: r.itemName, unit: r.unit, quantity: Number(r.quantity), value: Number(r.value) });
  }
  return out;
}

/** Các khoảng thời gian mỗi khách nằm trong nhóm trọng điểm, kèm chu kỳ liên hệ. */
export async function loadKeyWindows(customerIds: string[], now: Date) {
  const rows = await prisma.keyAccount.findMany({ where: { customerId: { in: customerIds } }, orderBy: { addedAt: "asc" } });
  const selling = sellingIds(await loadPurchases([...new Set(rows.map((r) => r.customerId))]), now);
  const day = (t: number) => Math.floor((t + 7 * 3600_000) / DAY) * DAY - 7 * 3600_000;
  const out = new Map<string, { from: number; to: number | null; cycle: number }[]>();
  for (const r of rows) {
    const w = { from: day(r.addedAt.getTime()), to: r.removedAt ? day(r.removedAt.getTime()) : null, cycle: r.contactCycleDays ?? defaultContactCycle(selling.has(r.customerId)) };
    (out.get(r.customerId) ?? out.set(r.customerId, []).get(r.customerId)!).push(w);
  }
  return out;
}

/** Tên/mã trên AMIS chưa khớp khách nào mà giống tên khách này — để quản trị gán tay. */
export async function unmatchedAccounts(customerName: string) {
  const { match, accounts } = await matcherAndAccounts();
  const key = companyKey(customerName);
  return accounts
    .filter((a) => !match(a) && similarity(companyKey(a.accountName), key) >= 0.6)
    .map((a) => ({ accountName: a.accountName, accountCode: a.accountCode, lines: a._count._all, value: Number(a._sum.value ?? 0) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 30);
}

/** Lần nạp/đồng bộ lịch sử gần nhất phải thành công (worker chỉ ghi lỗi hoặc kết quả nạp toàn bộ). */
export async function historyReady(): Promise<boolean> {
  const last = await prisma.syncLog.findFirst({
    where: { jobType: "AMIS_PURCHASE_LINES", status: { not: "RUNNING" } },
    orderBy: { startedAt: "desc" },
    select: { status: true },
  });
  return last?.status === "SUCCESS";
}

export const sellingIds = (purchases: Map<string, Line[]>, now: Date) =>
  new Set([...purchases].filter(([, ls]) => ls.some((l) => l.orderDate.getTime() >= now.getTime() - 365 * DAY)).map(([id]) => id));

const LIGHT_ORDER = { RED: 0, YELLOW: 1, GREEN: 2 } as const;

/** Tiền nợ quá hạn theo khách (gồm mã của hồ sơ đã gộp), cùng quy tắc với tab Vấn đề. */
async function overdueDebtByCustomer(customers: { id: string; customerCode: string }[]) {
  const out = new Map<string, number>();
  if (!customers.length) return out;
  const byCode = new Map(customers.map((c) => [normalizeCustomerCode(c.customerCode), c.id]));
  for (const a of await loadAliases(customers.map((c) => c.id))) byCode.set(a.code, a.primaryId);
  const invoices = await prisma.debtInvoice.findMany({
    where: { OR: [...byCode.keys()].map((c) => ({ customerCode: { contains: c, mode: "insensitive" as const } })) },
    select: { customerCode: true, dueDate: true, originalAmount: true, paidAmount: true },
  });
  for (const i of invoices) {
    const id = i.customerCode ? byCode.get(normalizeCustomerCode(i.customerCode)) : undefined;
    if (!id) continue;
    const n = { ...i, originalAmount: Number(i.originalAmount), paidAmount: Number(i.paidAmount) };
    if (countsAsOverdue(computeDebtStatus(n), i.customerCode!)) out.set(id, (out.get(id) ?? 0) + remainingAmount(n.originalAmount, n.paidAmount));
  }
  return out;
}

export async function keyRows(now: Date = new Date()) {
  const keys = await prisma.keyAccount.findMany({
    where: { removedAt: null },
    include: {
      customer: {
        include: {
          salesEmployee: { select: { name: true } },
          careLogs: { where: { outcome: { not: "NO_CONTACT" }, ...COUNTED_LOG }, select: { createdAt: true, channel: true } },
          keyActions: { where: { status: "OPEN" }, select: { dueDate: true } },
          keyIssues: { where: { closedAt: null }, select: { dueDate: true } },
          keyGoals: { where: { status: "APPROVED" } },
          tripStops: { where: { ...COUNTED_ANY_STOP_WHERE, trip: { status: "APPROVED" } }, select: { trip: { select: { visitDate: true } } } },
        },
      },
    },
  });
  const purchases = await loadPurchases(keys.map((k) => k.customerId));
  const selling = sellingIds(purchases, now);
  const debts = await overdueDebtByCustomer(keys.map((k) => k.customer));
  const t = new Date(now.getTime() + 7 * 3600_000);
  const year = t.getUTCFullYear();
  const quarter = Math.floor(t.getUTCMonth() / 3) + 1;
  const today = Date.UTC(year, t.getUTCMonth(), t.getUTCDate()) - 7 * 3600_000;
  const max = (xs: Date[]) => (xs.length ? new Date(Math.max(...xs.map((x) => x.getTime()))) : null);
  return keys
    .map((k) => {
      const c = k.customer;
      const visits = c.tripStops.map((s) => s.trip.visitDate);
      const contactCycle = k.contactCycleDays ?? defaultContactCycle(selling.has(c.id));
      const lastContactAt = max([...c.careLogs.map((l) => l.createdAt), ...visits]);
      const lastMeetAt = max([...c.careLogs.filter((l) => l.channel === "MEET").map((l) => l.createdAt), ...visits]);
      const overdueActions = c.keyActions.filter((a) => a.dueDate.getTime() < today).length;
      const alerts = keyAlerts({
        contactOverdue: cycleOverdue(k.addedAt, lastContactAt, contactCycle, now),
        meetOverdue: cycleOverdue(k.addedAt, lastMeetAt, k.meetCycleDays, now),
        openActions: c.keyActions.length,
        overdueActions,
        openIssues: c.keyIssues.length,
        overdueIssues: c.keyIssues.filter((i) => i.dueDate.getTime() < today).length,
        overdueDebt: debts.get(c.id) ?? 0,
      });
      return {
        ...alerts,
        customerId: c.id,
        customerCode: c.customerCode,
        customerName: c.customerName,
        salesEmployee: c.salesEmployee?.name ?? null,
        reason: k.reason,
        addedAt: k.addedAt,
        selling: selling.has(c.id),
        contactCycle,
        meetCycle: k.meetCycleDays,
        lastContactAt,
        lastMeetAt,
        openActions: c.keyActions.length,
        overdueActions,
        openIssues: c.keyIssues.length,
        goals: c.keyGoals
          .filter((g) => g.year === year && g.quarter === quarter)
          .map((g) => ({ type: g.type, target: Number(g.target), progress: goalProgress({ ...g, target: Number(g.target) }, purchases.get(c.id)!) })),
      };
    })
    .sort((a, b) => LIGHT_ORDER[a.light] - LIGHT_ORDER[b.light] || a.customerName.localeCompare(b.customerName, "vi"));
}
