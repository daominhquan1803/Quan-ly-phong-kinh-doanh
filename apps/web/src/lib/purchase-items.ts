import { normalizeCustomerCode } from "@hoanggia/db";
import { normalizeVN } from "./text-normalize";

const DAY = 86_400_000;
const VN = 7 * 3600_000;
const UNKNOWN = normalizeVN("(Không rõ tên hàng)");

type Account = { accountName: string; accountCode: string | null };
export const purchaseAccountKey = (a: Account) => `${normalizeVN(a.accountName)}|${a.accountCode ? normalizeCustomerCode(a.accountCode) : ""}`;

/** Truyền MỌI khách (kể cả khách thường) để mã của khách khác không bị khớp nhầm theo tên. */
export function buildMatcher(customers: { id: string; codes: string[]; names: string[] }[], links: { accountKey: string; customerId: string }[]) {
  const byLink = new Map(links.map((l) => [l.accountKey, l.customerId]));
  const byCode = new Map(customers.flatMap((c) => c.codes.map((x) => [x, c.id] as const)));
  const byName = new Map(customers.flatMap((c) => c.names.map((x) => [normalizeVN(x), c.id] as const)));
  return (a: Account): string | null =>
    byLink.get(purchaseAccountKey(a)) ??
    (a.accountCode ? byCode.get(normalizeCustomerCode(a.accountCode)) : undefined) ??
    byName.get(normalizeVN(a.accountName)) ??
    null;
}

export type Line = { amisOrderId: number; orderDate: Date; itemCode: string | null; itemName: string; unit: string | null; quantity: number; value: number };
export type ItemGroup = {
  key: string; name: string; unit: string | null;
  codes: { code: string | null; quantity: number; lastOrderAt: Date }[];
  lines: Line[]; monthly: Record<string, number>; value12: number; lastOrderAt: Date;
};

export const vnMonth = (d: Date) => new Date(d.getTime() + VN).toISOString().slice(0, 7);

export function lastMonths(now: Date, n: number): string[] {
  const t = new Date(now.getTime() + VN);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - (n - 1 - i), 1)).toISOString().slice(0, 7));
}

/** Một mặt hàng = các dòng cùng đơn vị nối với nhau qua chung mã HOẶC chung tên đã chuẩn hoá (một tên có thể nhiều mã). */
export function groupItems(lines: Line[], now: Date = new Date()): ItemGroup[] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const root = find(p);
    parent.set(x, root);
    return root;
  };
  const ids = (l: Line) => {
    const unit = normalizeVN(l.unit ?? "");
    const name = normalizeVN(l.itemName);
    const out: string[] = [];
    if (l.itemCode) out.push(`c|${unit}|${l.itemCode.trim().toUpperCase()}`);
    if (name !== UNKNOWN) out.push(`n|${unit}|${name}`);
    if (!out.length) out.push(`u|${unit}`);
    return out;
  };
  for (const l of lines) {
    const [first, ...others] = ids(l);
    for (const o of others) {
      const a = find(o);
      const b = find(first);
      if (a !== b) parent.set(a, b);
    }
  }
  const groups = new Map<string, Line[]>();
  for (const l of lines) {
    const k = find(ids(l)[0]);
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(l);
  }
  const yearAgo = now.getTime() - 365 * DAY;
  return [...groups.entries()]
    .map(([key, ls]) => {
      const sorted = [...ls].sort((a, b) => a.orderDate.getTime() - b.orderDate.getTime());
      const last = sorted[sorted.length - 1];
      const codes = new Map<string | null, { code: string | null; quantity: number; lastOrderAt: Date }>();
      const monthly: Record<string, number> = {};
      let value12 = 0;
      for (const l of sorted) {
        const c = codes.get(l.itemCode) ?? { code: l.itemCode, quantity: 0, lastOrderAt: l.orderDate };
        c.quantity += l.quantity;
        c.lastOrderAt = l.orderDate;
        codes.set(l.itemCode, c);
        monthly[vnMonth(l.orderDate)] = (monthly[vnMonth(l.orderDate)] ?? 0) + l.quantity;
        if (l.orderDate.getTime() >= yearAgo) value12 += l.value;
      }
      return { key, name: last.itemName, unit: last.unit, codes: [...codes.values()], lines: sorted, monthly, value12, lastOrderAt: last.orderDate };
    })
    .sort((a, b) => b.value12 - a.value12 || b.lastOrderAt.getTime() - a.lastOrderAt.getTime());
}

export function goalProgress(g: { year: number; quarter: number; type: string; target: number; deadline: Date }, lines: Line[]) {
  const startOf = (y: number, m: number) => Date.UTC(y, m, 1) - VN;
  const from = startOf(g.year, (g.quarter - 1) * 3);
  const to = startOf(g.year, g.quarter * 3);
  const deadlineEnd = Math.floor((g.deadline.getTime() + VN) / DAY) * DAY - VN + DAY; // hết ngày hạn (giờ VN)
  const until = Math.min(to, deadlineEnd);
  const sum = (a: number, b: number) => lines.filter((l) => l.orderDate.getTime() >= a && l.orderDate.getTime() < b).reduce((s, l) => s + l.value, 0);
  const none = { actual: null as number | null, lastYear: null as number | null, achieved: null as boolean | null };
  if (g.type === "REVENUE") {
    const actual = sum(from, to);
    return { actual, lastYear: sum(startOf(g.year - 1, (g.quarter - 1) * 3), startOf(g.year - 1, g.quarter * 3)), achieved: actual >= g.target };
  }
  if (g.type === "FIRST_PO") {
    const first = Math.min(...lines.map((l) => l.orderDate.getTime()));
    const ok = first >= from && first < until;
    return { ...none, actual: ok ? 1 : 0, achieved: ok };
  }
  if (g.type === "NEW_ITEM") {
    const actual = groupItems(lines).filter((grp) =>
      grp.lines.some((l) => {
        const t = l.orderDate.getTime();
        return t >= from && t < until && !grp.lines.some((p) => p.orderDate.getTime() < from && p.orderDate.getTime() >= t - 365 * DAY);
      }),
    ).length;
    return { ...none, actual, achieved: actual >= g.target };
  }
  return none;
}
