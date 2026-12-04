import { NextRequest, NextResponse } from "next/server";
import type { z } from "zod";
import { prisma } from "@hoanggia/db";
import { ForbiddenError, isSystemAdmin, requireSession, UnauthorizedError } from "./rbac";
import { canEditKey } from "./key-account";

export class BadInput extends Error {}

export function parse<S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadInput(r.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
  return r.data;
}

type Ctx = { session: Awaited<ReturnType<typeof requireSession>>; customer: { id: string; customerCode: string; customerName: string; salesEmployeeId: string | null } };

/** Khung chung cho /api/key-accounts/[customerId]/**: phải là khách đang trong nhóm; kiểm quyền theo `need`. */
export async function keyRoute(_req: NextRequest, customerId: string, need: "view" | "edit" | "full", fn: (ctx: Ctx) => Promise<unknown>) {
  try {
    const session = await requireSession();
    const customer = await prisma.customer.findFirst({
      where: { id: customerId, keyAccounts: { some: { removedAt: null } } },
      select: { id: true, customerCode: true, customerName: true, salesEmployeeId: true },
    });
    if (!customer) return NextResponse.json({ error: "Không phải khách trọng điểm" }, { status: 404 });
    if (need === "full" && !isSystemAdmin(session)) throw new ForbiddenError("Chỉ quản trị hệ thống được thực hiện thao tác này");
    if (need === "edit" && !canEditKey(session, customer.salesEmployeeId)) throw new ForbiddenError("Chỉ NVKD phụ trách hoặc quản trị được sửa");
    return NextResponse.json(await fn({ session, customer }));
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
    if (err instanceof BadInput) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("key-accounts error", err);
    return NextResponse.json({ error: "Không thực hiện được" }, { status: 500 });
  }
}
