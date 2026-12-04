import { NextRequest } from "next/server";
import { prisma } from "@hoanggia/db";
import { aliasSchema } from "@/lib/key-account";
import { groupItems, lastMonths, purchaseAccountKey, vnMonth } from "@/lib/purchase-items";
import { historyReady, loadPurchases, unmatchedAccounts } from "@/lib/key-account-query";
import { keyRoute, parse } from "@/lib/key-account-route";

export const dynamic = "force-dynamic";
type P = { params: { customerId: string } };

export const GET = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "view", async ({ customer }) => {
    const lines = (await loadPurchases([customer.id])).get(customer.id)!;
    const months = lastMonths(new Date(), 24);
    const value = new Map<string, number>();
    for (const l of lines) value.set(vnMonth(l.orderDate), (value.get(vnMonth(l.orderDate)) ?? 0) + l.value);
    return {
      ready: await historyReady(),
      months,
      monthlyValue: months.map((m) => ({ month: m, value: value.get(m) ?? 0 })),
      items: groupItems(lines).map(({ lines: _omit, ...g }) => g),
      unmatched: await unmatchedAccounts(customer.customerName),
      aliases: await prisma.keyPurchaseAlias.findMany({ where: { customerId: customer.id } }),
    };
  });

export const POST = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "full", async ({ customer }) => {
    const v = parse(aliasSchema, await req.json());
    const account = { accountName: v.accountName, accountCode: v.accountCode ?? null };
    const accountKey = purchaseAccountKey(account);
    await prisma.keyPurchaseAlias.upsert({ where: { accountKey }, create: { accountKey, ...account, customerId: customer.id }, update: { customerId: customer.id } });
    return { ok: true };
  });

export const PATCH = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "full", async ({ customer }) => {
    const { accountKey } = await req.json();
    await prisma.keyPurchaseAlias.deleteMany({ where: { accountKey: String(accountKey), customerId: customer.id } });
    return { ok: true };
  });
