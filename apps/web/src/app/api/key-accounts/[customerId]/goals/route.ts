import { NextRequest } from "next/server";
import { prisma } from "@hoanggia/db";
import { goalSchema, ymdToDate } from "@/lib/key-account";
import { goalProgress } from "@/lib/purchase-items";
import { historyReady, loadPurchases } from "@/lib/key-account-query";
import { isSystemAdmin, ForbiddenError } from "@/lib/rbac";
import { BadInput, keyRoute, parse } from "@/lib/key-account-route";

export const dynamic = "force-dynamic";
type P = { params: { customerId: string } };

export const GET = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "view", async ({ customer }) => {
    const [goals, purchases, ready] = await Promise.all([
      prisma.keyGoal.findMany({ where: { customerId: customer.id }, orderBy: [{ year: "desc" }, { quarter: "desc" }] }),
      loadPurchases([customer.id]),
      historyReady(),
    ]);
    const lines = purchases.get(customer.id)!;
    return {
      historyReady: ready,
      goals: goals.map((g) => ({ ...g, target: Number(g.target), progress: goalProgress({ ...g, target: Number(g.target) }, lines) })),
    };
  });

export const POST = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "edit", async ({ session, customer }) => {
    const v = parse(goalSchema, await req.json());
    return { goal: await prisma.keyGoal.create({ data: { ...v, deadline: ymdToDate(v.deadline), customerId: customer.id, createdById: session.user.id } }) };
  });

export const PATCH = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "edit", async ({ session, customer }) => {
    const { id, decision, result, ...body } = await req.json();
    let data: object;
    if (decision) {
      if (!isSystemAdmin(session)) throw new ForbiddenError("Chỉ quản trị hệ thống duyệt mục tiêu");
      if (decision !== "APPROVED" && decision !== "REJECTED") throw new BadInput("Quyết định không hợp lệ");
      data = { status: decision, approvedById: session.user.id, approvedAt: new Date() };
    } else if (typeof result === "string") {
      data = { result: result.trim().slice(0, 1000) || null };
    } else {
      const v = parse(goalSchema, body);
      data = { ...v, deadline: ymdToDate(v.deadline), status: "PROPOSED", approvedById: null, approvedAt: null };
    }
    const r = await prisma.keyGoal.updateMany({ where: { id: String(id), customerId: customer.id }, data });
    if (!r.count) throw new BadInput("Không tìm thấy mục tiêu");
    return { ok: true };
  });
