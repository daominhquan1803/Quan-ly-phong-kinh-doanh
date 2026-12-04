import { NextRequest } from "next/server";
import { prisma } from "@hoanggia/db";
import { contactSchema } from "@/lib/key-account";
import { BadInput, keyRoute, parse } from "@/lib/key-account-route";

export const dynamic = "force-dynamic";
type P = { params: { customerId: string } };

export const GET = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "view", async ({ customer }) => ({
    isKey: true,
    contacts: await prisma.customerContact.findMany({ where: { customerId: customer.id }, orderBy: [{ active: "desc" }, { name: "asc" }] }),
  }));

export const POST = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "edit", async ({ customer }) => ({
    contact: await prisma.customerContact.create({ data: { ...parse(contactSchema, await req.json()), customerId: customer.id } }),
  }));

export const PATCH = (req: NextRequest, { params }: P) =>
  keyRoute(req, params.customerId, "edit", async ({ customer }) => {
    const { id, ...body } = await req.json();
    const r = await prisma.customerContact.updateMany({ where: { id: String(id), customerId: customer.id }, data: parse(contactSchema, body) });
    if (!r.count) throw new BadInput("Không tìm thấy người liên hệ");
    return { ok: true };
  });
