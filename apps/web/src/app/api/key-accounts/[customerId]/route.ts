import { NextRequest } from "next/server";
import { prisma } from "@hoanggia/db";
import { canEditKey, defaultContactCycle, missingRoles } from "@/lib/key-account";
import { loadPurchases, sellingIds } from "@/lib/key-account-query";
import { isSystemAdmin } from "@/lib/rbac";
import { keyRoute } from "@/lib/key-account-route";

export const dynamic = "force-dynamic";

export const GET = (req: NextRequest, { params }: { params: { customerId: string } }) =>
  keyRoute(req, params.customerId, "view", async ({ session, customer }) => {
    const [keyAccount, contacts, users, purchases, owner, attentions] = await Promise.all([
      prisma.keyAccount.findFirst({ where: { customerId: customer.id, removedAt: null } }),
      prisma.customerContact.findMany({ where: { customerId: customer.id }, select: { roles: true, active: true } }),
      prisma.user.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      loadPurchases([customer.id]),
      customer.salesEmployeeId ? prisma.user.findUnique({ where: { id: customer.salesEmployeeId }, select: { name: true } }) : null,
      prisma.keyNote.findMany({ where: { customerId: customer.id, type: "ATTENTION", resolvedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, content: true } }),
    ]);
    const selling = sellingIds(purchases, new Date()).has(customer.id);
    return {
      customer: { ...customer, salesEmployeeName: owner?.name ?? null },
      keyAccount,
      selling,
      contactCycle: keyAccount?.contactCycleDays ?? defaultContactCycle(selling),
      missingRoles: missingRoles(contacts),
      users,
      attentions,
      canEdit: canEditKey(session, customer.salesEmployeeId),
      canManage: isSystemAdmin(session),
    };
  });
