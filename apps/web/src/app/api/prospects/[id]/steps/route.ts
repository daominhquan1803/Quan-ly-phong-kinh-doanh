import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@hoanggia/db";
import { ForbiddenError, requireSession } from "@/lib/rbac";
import { addStep, getProspectDetail, stepSchema } from "@/lib/prospect-track-data";
import { failProspect } from "@/lib/prospect-route";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await requireSession();
    const d = await getProspectDetail(params.id);
    if (!d) return NextResponse.json({ error: "Không tìm thấy khách" }, { status: 404 });
    if (session.user.role !== "ADMIN" && d.assigneeId !== session.user.id) throw new ForbiddenError("Không phải khách của bạn");
    return NextResponse.json(d);
  } catch (e) {
    return failProspect(e);
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await requireSession();
    const p = await prisma.leadProspect.findUnique({ where: { id: params.id }, select: { assigneeId: true, appOwned: true, track: true } });
    if (!p || !p.appOwned) return NextResponse.json({ error: "Không tìm thấy khách" }, { status: 404 });
    const isAdmin = session.user.role === "ADMIN" && (session.user.accessLevel ?? "FULL") !== "VIEWER";
    if (!isAdmin && p.assigneeId !== session.user.id) throw new ForbiddenError("Chỉ NVKD phụ trách được ghi bước");
    if (["RECLAIMED", "KEY", "LOST"].includes(p.track)) return NextResponse.json({ error: "Khách đã đóng, không ghi thêm bước" }, { status: 400 });
    const v = stepSchema.safeParse(await req.json());
    if (!v.success) return NextResponse.json({ error: v.error.issues[0]?.message }, { status: 400 });
    return NextResponse.json({ ok: true, ...(await addStep(params.id, session.user.id, v.data)) });
  } catch (e) {
    return failProspect(e);
  }
}
