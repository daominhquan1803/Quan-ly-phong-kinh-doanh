import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@hoanggia/db";
import { requireSession, ForbiddenError, UnauthorizedError } from "@/lib/rbac";
import { LOST_REASONS, type LostReason } from "@/lib/new-customer";
import { effectiveReason, vnDayStart } from "@/lib/weekly-review";

export const dynamic = "force-dynamic";

const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("next"),
    nextAction: z.string().trim().min(3).max(300),
    nextActionAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    nextOwnerId: z.string().min(1),
  }),
  z.object({
    action: z.literal("lost"),
    lostReason: z.enum(Object.keys(LOST_REASONS) as [LostReason, ...LostReason[]]),
    lostNote: z.string().trim().max(500),
  }),
]);

/** Người phụ trách báo giá hoặc admin được ghi (tài khoản chỉ xem đã bị middleware chặn). */
async function load(id: string) {
  const session = await requireSession();
  const quote = await prisma.quoteRequest.findFirst({ where: { id, sourceApp: "BAOGIA_APP" } });
  if (!quote) return { quote: null, canEdit: false };
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { quoteAssigneeCode: true } });
  const canEdit =
    session.user.accessLevel !== "VIEWER" &&
    (session.user.role === "ADMIN" || (!!quote.assigneeRaw && user?.quoteAssigneeCode === quote.assigneeRaw));
  return { quote, canEdit };
}

function fail(err: unknown) {
  if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
  if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
  console.error("quote follow-up error", err);
  return NextResponse.json({ error: "Không lưu được việc tiếp theo" }, { status: 500 });
}

const notFound = () => NextResponse.json({ error: "Không tìm thấy báo giá từ app báo giá" }, { status: 404 });
const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const { quote, canEdit } = await load(params.id);
    if (!quote) return notFound();
    const users = await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
    const assignee = quote.assigneeRaw
      ? await prisma.user.findUnique({ where: { quoteAssigneeCode: quote.assigneeRaw }, select: { id: true } })
      : null;
    return NextResponse.json({
      canEdit,
      users,
      title: [quote.sourceCode, quote.customerName].filter(Boolean).join(" · "),
      product: quote.productInterest,
      status: quote.status,
      nextAction: quote.nextAction,
      nextActionAt: quote.nextActionAt,
      nextOwnerId: quote.nextOwnerId ?? assignee?.id ?? null,
      lostReason: quote.status === "LOST" ? effectiveReason(quote) : null,
      lostNote: quote.lostReason ? quote.lostNote : quote.lostNoteApp,
    });
  } catch (err) {
    return fail(err);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const { quote, canEdit } = await load(params.id);
    if (!quote) return notFound();
    if (!canEdit) throw new ForbiddenError("Chỉ người phụ trách báo giá hoặc quản trị được sửa");
    const parsed = body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return bad("Thiếu hoặc sai thông tin");
    const input = parsed.data;

    if (input.action === "lost") {
      if (quote.status !== "LOST") return bad("Đơn chưa thua");
      if (input.lostReason === "OTHER" && !input.lostNote) return bad('Lý do "Khác" phải ghi chú');
      await prisma.quoteRequest.update({ where: { id: quote.id }, data: { lostReason: input.lostReason, lostNote: input.lostNote || null } });
    } else {
      const nextActionAt = new Date(`${input.nextActionAt}T00:00:00+07:00`);
      if (!(nextActionAt >= vnDayStart(new Date()))) return bad("Ngày hẹn phải từ hôm nay");
      const owner = await prisma.user.findFirst({ where: { id: input.nextOwnerId, active: true }, select: { id: true } });
      if (!owner) return bad("Người làm không hợp lệ");
      await prisma.quoteRequest.update({
        where: { id: quote.id },
        data: { nextAction: input.nextAction, nextActionAt, nextOwnerId: owner.id, followUpAt: new Date() },
      });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return fail(err);
  }
}
