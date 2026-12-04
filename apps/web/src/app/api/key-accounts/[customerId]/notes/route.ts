import { NextRequest } from "next/server";
import { prisma } from "@hoanggia/db";
import { noteSchema } from "@/lib/key-account";
import { isSystemAdmin, ForbiddenError } from "@/lib/rbac";
import { keyRoute, parse } from "@/lib/key-account-route";

export const dynamic = "force-dynamic";
type P = { params: { customerId: string } };

export const GET = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "view", async ({ customer }) => ({
    notes: await prisma.keyNote.findMany({ where: { customerId: customer.id }, orderBy: { createdAt: "desc" }, include: { author: { select: { name: true } } } }),
  }));

export const POST = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "edit", async ({ session, customer }) => {
    const data = parse(noteSchema, await req.json());
    if (data.type === "DIRECTIVE" && !isSystemAdmin(session)) throw new ForbiddenError("Chỉ quản trị hệ thống ghi chỉ đạo");
    return { note: await prisma.keyNote.create({ data: { ...data, customerId: customer.id, authorId: session.user.id } }) };
  });

export const PATCH = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "full", async ({ customer }) => {
    const { id } = await req.json();
    await prisma.keyNote.updateMany({ where: { id: String(id), customerId: customer.id, resolvedAt: null }, data: { resolvedAt: new Date() } });
    return { ok: true };
  });
