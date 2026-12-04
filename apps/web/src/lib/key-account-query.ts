import { prisma, normalizeCustomerCode } from "@hoanggia/db";
import { loadAliases, VISIBLE_CUSTOMER } from "./customer-merge";
import { companyKey } from "./lead-care";
import { similarity } from "./text-normalize";
import { buildMatcher, type Line } from "./purchase-items";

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
