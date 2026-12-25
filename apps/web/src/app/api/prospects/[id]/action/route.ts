import { NextRequest, NextResponse } from "next/server";
import { requireSystemAdmin } from "@/lib/rbac";
import { actionSchema, applyAction } from "@/lib/prospect-track-data";
import { failProspect } from "@/lib/prospect-route";

export const dynamic = "force-dynamic";

/** Chỉ quản trị hệ thống (anh Quân): gia hạn, thu hồi, giao lại, chuyển trọng điểm. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await requireSystemAdmin();
    const v = actionSchema.safeParse(await req.json());
    if (!v.success) return NextResponse.json({ error: v.error.issues[0]?.message }, { status: 400 });
    return NextResponse.json({ ok: true, ...(((await applyAction(params.id, session.user.id, v.data)) as object | undefined) ?? {}) });
  } catch (e) {
    return failProspect(e);
  }
}
