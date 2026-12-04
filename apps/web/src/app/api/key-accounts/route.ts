import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@hoanggia/db";
import { keyAccountSchema, MEET_CYCLE_DEFAULT } from "@/lib/key-account";
import { keyRows } from "@/lib/key-account-query";
import { ForbiddenError, isSystemAdmin, requireSession, requireSystemAdmin, UnauthorizedError } from "@/lib/rbac";

export const dynamic = "force-dynamic";

function fail(err: unknown) {
  if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
  if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
  console.error("key-accounts error", err);
  return NextResponse.json({ error: "Không thực hiện được" }, { status: 500 });
}

export async function GET() {
  try {
    const session = await requireSession();
    return NextResponse.json({ rows: await keyRows(), canManage: isSystemAdmin(session) });
  } catch (e) {
    return fail(e);
  }
}

/** Đưa khách vào nhóm, hoặc đổi lý do/chu kỳ nếu đang ở trong nhóm. */
export async function POST(req: NextRequest) {
  try {
    await requireSystemAdmin();
    const p = keyAccountSchema.safeParse(await req.json());
    if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message }, { status: 400 });
    const { customerId, ...rest } = p.data;
    const data = { reason: rest.reason, contactCycleDays: rest.contactCycleDays ?? null, meetCycleDays: rest.meetCycleDays ?? MEET_CYCLE_DEFAULT };
    const current = await prisma.keyAccount.findFirst({ where: { customerId, removedAt: null }, select: { id: true } });
    if (current) await prisma.keyAccount.update({ where: { id: current.id }, data });
    else await prisma.keyAccount.create({ data: { ...data, customerId } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await requireSystemAdmin();
    const { customerId } = await req.json();
    await prisma.keyAccount.updateMany({ where: { customerId: String(customerId), removedAt: null }, data: { removedAt: new Date() } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
