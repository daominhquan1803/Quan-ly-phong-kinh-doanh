import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@hoanggia/db";
import { isSystemAdmin, requireSession, requireSystemAdmin } from "@/lib/rbac";
import { collectWarnings, getActiveSnapshot, getKpiForMonth, lockMonth, reopenMonth } from "@/lib/kpi-snapshot";
import { kpiError, monthSchema } from "@/lib/kpi-api";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const p = monthSchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!p.success) return NextResponse.json({ error: "Tháng không hợp lệ" }, { status: 400 });
    const { year, month } = p.data;
    if (!isSystemAdmin(session)) {
      const snap = await getActiveSnapshot(year, month);
      return NextResponse.json({ lock: snap?.lock ?? null, warnings: [], people: [] });
    }
    const [{ data, lock }, salesCount] = await Promise.all([getKpiForMonth(year, month), prisma.user.count({ where: { role: "SALES", active: true } })]);
    const people = [
      ...data.sales.map((s) => ({ userId: s.employeeId, name: s.employeeName })),
      ...data.admins.map((a) => ({ userId: a.adminId, name: a.adminName })),
    ].map((x) => ({ ...x, note: data.notes[x.userId] ?? "" }));
    return NextResponse.json({ lock, warnings: lock ? [] : collectWarnings(data, salesCount), people });
  } catch (err) {
    return kpiError(err, "kpi lock GET error", "Không tải được trạng thái chốt");
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSystemAdmin();
    const p = monthSchema.safeParse(await req.json().catch(() => null));
    if (!p.success) return NextResponse.json({ error: "Tháng không hợp lệ" }, { status: 400 });
    await lockMonth(p.data.year, p.data.month, session.user.id);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    return kpiError(err, "kpi lock POST error", "Không chốt được KPI");
  }
}

const reopenSchema = monthSchema.extend({ reason: z.string().trim().min(3, "Ghi lý do mở chốt").max(500) });

export async function DELETE(req: NextRequest) {
  try {
    const session = await requireSystemAdmin();
    const p = reopenSchema.safeParse(await req.json().catch(() => null));
    if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" }, { status: 400 });
    await reopenMonth(p.data.year, p.data.month, session.user.id, p.data.reason);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return kpiError(err, "kpi lock DELETE error", "Không mở chốt được");
  }
}
