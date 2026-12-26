import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@hoanggia/db";
import { requireSession, requireSystemAdmin, isSystemAdmin, UnauthorizedError, ForbiddenError } from "@/lib/rbac";
import { getWarnings } from "@/lib/warnings";
import { isZaloConfigured, sendZaloText } from "@/lib/zalo-api";

export const dynamic = "force-dynamic";

function fail(err: unknown, message: string) {
  if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
  if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
  console.error("dashboard/warnings error", err);
  return NextResponse.json({ error: message }, { status: 500 });
}

export async function GET() {
  try {
    const session = await requireSession();
    const data = await getWarnings(session.user.role === "ADMIN" ? undefined : session.user.id);
    return NextResponse.json({ ...data, canSend: isSystemAdmin(session) && isZaloConfigured() });
  } catch (err) {
    return fail(err, "Không tải được cảnh báo");
  }
}

const sendSchema = z.object({ userId: z.string().min(1) });

/** Gửi tin nhắc cho 1 nhân viên. Nội dung dựng lại ở server, không nhận chữ từ client. */
export async function POST(req: NextRequest) {
  try {
    await requireSystemAdmin();
    const parsed = sendSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Yêu cầu không hợp lệ" }, { status: 400 });
    const { userId } = parsed.data;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { zaloChatId: true, active: true } });
    if (!user?.active || !user.zaloChatId) return NextResponse.json({ error: "Nhân viên chưa liên kết Zalo" }, { status: 400 });
    const card = (await getWarnings(userId)).cards[0];
    if (!card) return NextResponse.json({ error: "Không còn việc cần nhắc" }, { status: 400 });
    const r = await sendZaloText(user.zaloChatId, card.message);
    if (!r.ok) return NextResponse.json({ error: `Zalo không gửi được: ${r.error}` }, { status: 502 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return fail(err, "Không gửi được tin nhắc");
  }
}
