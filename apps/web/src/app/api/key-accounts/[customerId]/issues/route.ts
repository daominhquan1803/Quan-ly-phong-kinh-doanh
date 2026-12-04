import { NextRequest } from "next/server";
import { prisma, normalizeCustomerCode } from "@hoanggia/db";
import { ISSUE_DUE_DAYS, issuePatchSchema, issueSchema, ymdToDate } from "@/lib/key-account";
import { isOrderOverdue } from "@/lib/order-status";
import { computeDebtStatus, countsAsOverdue, remainingAmount } from "@/lib/debt-status";
import { loadAliases } from "@/lib/customer-merge";
import { BadInput, keyRoute, parse } from "@/lib/key-account-route";

export const dynamic = "force-dynamic";
type P = { params: { customerId: string } };

export const GET = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "view", async ({ customer }) => {
    const codes = new Set([normalizeCustomerCode(customer.customerCode), ...(await loadAliases([customer.id])).map((a) => a.code)]);
    const mine = (c: string | null) => !!c && codes.has(normalizeCustomerCode(c));
    // lọc thô "chứa mã" rồi so mã đã chuẩn hoá (dữ liệu gốc có thể còn tiền tố "T.", dấu chấm cuối)
    const where = { OR: [...codes].map((c) => ({ customerCode: { contains: c, mode: "insensitive" as const } })) };
    const [issues, defects, orders, invoices] = await Promise.all([
      prisma.keyIssue.findMany({
        where: { customerId: customer.id },
        orderBy: [{ closedAt: { sort: "desc", nulls: "first" } }, { dueDate: "asc" }],
        include: { owner: { select: { name: true } }, updates: { orderBy: { createdAt: "asc" }, include: { author: { select: { name: true } } } } },
      }),
      prisma.defectReport.findMany({ where: { ...where, status: "OPEN" }, select: { id: true, reportNumber: true, reportDate: true, description: true, customerCode: true } }),
      prisma.order.findMany({ where: { ...where, status: { in: ["CONFIRMED", "PRODUCING", "PARTIAL_DELIVERED", "NEW"] } }, select: { id: true, orderCode: true, status: true, expectedDeliveryDate: true, customerCode: true } }),
      prisma.debtInvoice.findMany({ where, select: { id: true, invoiceNumber: true, dueDate: true, originalAmount: true, paidAmount: true, customerCode: true } }),
    ]);
    return {
      issues,
      defects: defects.filter((d) => mine(d.customerCode)),
      lateOrders: orders.filter((o) => mine(o.customerCode) && isOrderOverdue(o)),
      overdueDebts: invoices
        .map((i) => ({ ...i, originalAmount: Number(i.originalAmount), paidAmount: Number(i.paidAmount) }))
        .filter((i) => mine(i.customerCode) && countsAsOverdue(computeDebtStatus(i), i.customerCode))
        .map((i) => ({ id: i.id, invoiceNumber: i.invoiceNumber, dueDate: i.dueDate, remaining: remainingAmount(i.originalAmount, i.paidAmount) })),
    };
  });

export const POST = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "edit", async ({ customer }) => {
    const v = parse(issueSchema, await req.json());
    const dueDate = v.dueDate ? ymdToDate(v.dueDate) : new Date(Date.now() + ISSUE_DUE_DAYS * 86_400_000);
    return { issue: await prisma.keyIssue.create({ data: { ...v, dueDate, customerId: customer.id } }) };
  });

export const PATCH = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "edit", async ({ session, customer }) => {
    const { id, ...body } = await req.json();
    const v = parse(issuePatchSchema, body);
    const issue = await prisma.keyIssue.findFirst({ where: { id: String(id), customerId: customer.id, closedAt: null }, select: { id: true } });
    if (!issue) throw new BadInput("Không tìm thấy vấn đề đang mở");
    await prisma.keyIssue.update({
      where: { id: issue.id },
      data: {
        ...(v.update ? { updates: { create: { content: v.update, authorId: session.user.id } } } : {}),
        ...(v.close ? { closedAt: new Date(), resolution: v.resolution } : {}),
      },
    });
    return { ok: true };
  });
