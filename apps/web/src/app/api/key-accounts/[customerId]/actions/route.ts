import { NextRequest } from "next/server";
import { prisma } from "@hoanggia/db";
import { actionPatchSchema, actionSchema, changeDue, ymdToDate, type DueChange } from "@/lib/key-account";
import { BadInput, keyRoute, parse } from "@/lib/key-account-route";

export const dynamic = "force-dynamic";
type P = { params: { customerId: string } };

export const GET = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "view", async ({ customer }) => ({
    actions: await prisma.keyAction.findMany({
      where: { customerId: customer.id },
      orderBy: [{ status: "desc" }, { dueDate: "asc" }], // "OPEN" trước "DONE"
      include: { assignee: { select: { name: true } } },
    }),
  }));

export const POST = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "edit", async ({ customer }) => {
    const v = parse(actionSchema, await req.json());
    if (v.goalId && !(await prisma.keyGoal.count({ where: { id: v.goalId, customerId: customer.id } }))) throw new BadInput("Mục tiêu không thuộc khách này");
    return { action: await prisma.keyAction.create({ data: { ...v, dueDate: ymdToDate(v.dueDate), customerId: customer.id } }) };
  });

export const PATCH = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "edit", async ({ session, customer }) => {
    const { id, ...body } = await req.json();
    const v = parse(actionPatchSchema, body);
    const a = await prisma.keyAction.findFirst({ where: { id: String(id), customerId: customer.id, status: "OPEN" } });
    if (!a) throw new BadInput("Không tìm thấy việc đang mở");
    const due = v.dueDate ? changeDue({ dueDate: a.dueDate, dueHistory: a.dueHistory as DueChange[] }, ymdToDate(v.dueDate), v.reason!, session.user.id, new Date()) : {};
    const close = v.close ? { status: "DONE", result: v.result, closedAt: new Date() } : {};
    await prisma.keyAction.update({ where: { id: a.id }, data: { ...due, ...close } });
    return { ok: true };
  });
