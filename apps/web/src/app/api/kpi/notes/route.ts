import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@hoanggia/db";
import { requireSystemAdmin } from "@/lib/rbac";
import { assertMonthOpen } from "@/lib/kpi-snapshot";
import { kpiError, monthSchema } from "@/lib/kpi-api";

export const dynamic = "force-dynamic";

const schema = monthSchema.extend({ userId: z.string().min(1), note: z.string().trim().max(2000) });

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSystemAdmin();
    const p = schema.safeParse(await req.json().catch(() => null));
    if (!p.success) return NextResponse.json({ error: "Dữ liệu không hợp lệ" }, { status: 400 });
    const { year, month, userId, note } = p.data;
    await assertMonthOpen(year, month);
    await prisma.kpiReviewNote.upsert({
      where: { year_month_userId: { year, month, userId } },
      create: { year, month, userId, note, updatedById: session.user.id },
      update: { note, updatedById: session.user.id },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return kpiError(err, "kpi notes PUT error", "Không lưu được nhận xét");
  }
}
