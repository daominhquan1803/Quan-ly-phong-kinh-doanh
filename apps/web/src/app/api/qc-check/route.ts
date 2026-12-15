import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@hoanggia/db";
import { ForbiddenError, UnauthorizedError, isSystemAdmin, requireSession, requireSystemAdmin } from "@/lib/rbac";

export const dynamic = "force-dynamic";

function fail(e: unknown) {
  if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  if (e instanceof ForbiddenError) return NextResponse.json({ error: e.message }, { status: 403 });
  throw e;
}

/** Công tắc + danh sách đơn nháp đã quét. Mọi người dùng đăng nhập đều xem được; chỉ quản trị hệ thống bật/tắt. */
export async function GET() {
  try {
    const session = await requireSession();
    const [setting, rows] = await Promise.all([
      prisma.qcCheckSetting.findUnique({ where: { id: "main" } }),
      prisma.draftOrderQcCheck.findMany({ orderBy: { checkedAt: "desc" }, take: 200 }),
    ]);
    const owner = setting?.ownerUserId ? await prisma.user.findUnique({ where: { id: setting.ownerUserId }, select: { name: true } }) : null;
    return NextResponse.json({
      canEdit: isSystemAdmin(session),
      setting: { enabled: setting?.enabled ?? false, dryRun: setting?.dryRun ?? true, ownerName: owner?.name ?? null },
      rows,
    });
  } catch (e) {
    return fail(e);
  }
}

/** Bật/tắt và chế độ chạy thử. Người bấm lưu thành người nhận tin (cần đã liên kết Zalo). */
export async function PATCH(req: NextRequest) {
  try {
    const session = await requireSystemAdmin();
    const body = (await req.json().catch(() => ({}))) as { enabled?: boolean; dryRun?: boolean };
    const me = await prisma.user.findUnique({ where: { id: session.user.id }, select: { zaloChatId: true } });
    if (!me?.zaloChatId) return NextResponse.json({ error: "Tài khoản này chưa liên kết Zalo bot — liên kết trước để nhận tin kiểm tra QC" }, { status: 400 });
    const data = {
      ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
      ...(typeof body.dryRun === "boolean" ? { dryRun: body.dryRun } : {}),
      ownerUserId: session.user.id,
    };
    await prisma.qcCheckSetting.upsert({ where: { id: "main" }, create: { id: "main", ...data }, update: data });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
