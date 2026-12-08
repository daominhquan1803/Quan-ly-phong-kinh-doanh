import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@hoanggia/db";
import { requireSession, isSystemAdmin, UnauthorizedError, ForbiddenError } from "@/lib/rbac";
import { DAY, WINDOW_DAYS, LOST_REASONS, enoughAttempts, matchFirstOrder, type LostReason } from "@/lib/new-customer";
import { loadOrdersFor } from "@/lib/new-customer-data";

export const dynamic = "force-dynamic";

class BadRequest extends Error {}

const text = z.string().trim().min(1).max(1000);
const date = z.coerce.date();
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("log"), text, nextAction: text, nextActionAt: date, stage: z.enum(["CARING", "WAITING"]) }),
  z.object({ action: z.literal("requestClose"), reason: z.enum(Object.keys(LOST_REASONS) as [LostReason, ...LostReason[]]), text }),
  z.object({ action: z.literal("requestExtend"), extendTo: date, text }),
  z.object({ action: z.literal("directiveDone"), text }),
  z.object({ action: z.literal("review"), approve: z.boolean(), text: z.string().trim().max(1000).optional(), due: date.optional() }),
  z.object({ action: z.literal("directive"), text, due: date }),
  z.object({ action: z.literal("reopen"), text }),
  z.object({ action: z.literal("linkOrder"), orderCode: z.string().trim().max(50) }),
  z.object({ action: z.literal("reassign"), employeeId: z.string().min(1) }),
]);

const ADMIN_ACTIONS = new Set(["review", "directive", "reopen", "linkOrder", "reassign"]);
const vn = (d: Date) => d.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

function fail(err: unknown, context: string) {
  if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
  if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
  if (err instanceof BadRequest) return NextResponse.json({ error: err.message }, { status: 400 });
  console.error(context, err);
  return NextResponse.json({ error: "Không xử lý được" }, { status: 500 });
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireSession();
    const notes = await prisma.newCustomerNote.findMany({
      where: { newCustomerId: params.id },
      orderBy: { createdAt: "desc" },
      select: { id: true, kind: true, text: true, createdAt: true, author: { select: { name: true } } },
    });
    return NextResponse.json({ notes });
  } catch (err) {
    return fail(err, "new-customers/[id] GET error");
  }
}

/** Mọi thao tác đổi hồ sơ đều ghi 1 dòng nhật ký trong cùng giao dịch. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await requireSession();
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new BadRequest("Thiếu hoặc sai thông tin");
    const body = parsed.data;
    const c = await prisma.newCustomer.findUnique({ where: { id: params.id } });
    if (!c) return NextResponse.json({ error: "Không tìm thấy hồ sơ" }, { status: 404 });

    const admin = isSystemAdmin(session);
    if (ADMIN_ACTIONS.has(body.action) ? !admin : !admin && session.user.id !== c.employeeId) {
      throw new ForbiddenError(ADMIN_ACTIONS.has(body.action) ? "Chỉ quản trị hệ thống được thực hiện" : "Chỉ người phụ trách được cập nhật");
    }

    if (body.action === "log" || body.action === "requestClose" || body.action === "requestExtend") {
      if (c.stage === "LOST" || matchFirstOrder(c, await loadOrdersFor([c]))) throw new BadRequest("Hồ sơ đã kết thúc");
      if (c.stage === "CLOSE_REQUESTED") throw new BadRequest("Đang chờ duyệt đóng");
    }

    let data: Record<string, unknown>;
    let note: { kind: "NOTE" | "STAGE" | "DIRECTIVE" | "REVIEW"; text: string };

    switch (body.action) {
      case "log":
        data = { stage: body.stage, nextAction: body.nextAction, nextActionAt: body.nextActionAt };
        note = { kind: "NOTE", text: `${body.text}\nViệc tiếp theo: ${body.nextAction} (hạn ${vn(body.nextActionAt)})` };
        break;
      case "requestClose": {
        if (body.reason === "NO_RESPONSE") {
          const logs = await prisma.newCustomerNote.findMany({ where: { newCustomerId: c.id, kind: "NOTE" }, select: { createdAt: true } });
          if (!enoughAttempts(logs.map((l) => l.createdAt))) throw new BadRequest('"Khách không phản hồi" cần ít nhất 3 lần trao đổi, cách nhau từ 5 ngày');
        }
        data = { stage: "CLOSE_REQUESTED", lostReason: body.reason, lostNote: body.text, extendTo: null, extendReason: null };
        note = { kind: "STAGE", text: `Đề nghị đóng: ${LOST_REASONS[body.reason]}. ${body.text}` };
        break;
      }
      case "requestExtend": {
        const max = Math.max(c.dueAt.getTime(), Date.now()) + WINDOW_DAYS * DAY;
        if (body.extendTo <= c.dueAt || body.extendTo.getTime() > max) throw new BadRequest(`Hạn mới phải sau hạn cũ và không quá ${WINDOW_DAYS} ngày`);
        data = { extendTo: body.extendTo, extendReason: body.text };
        note = { kind: "STAGE", text: `Xin gia hạn đến ${vn(body.extendTo)}: ${body.text}` };
        break;
      }
      case "directiveDone":
        if (!c.directive || c.directiveDone) throw new BadRequest("Không có chỉ đạo đang chờ phản hồi");
        data = { directiveDone: new Date() };
        note = { kind: "DIRECTIVE", text: `Phản hồi chỉ đạo: ${body.text}` };
        break;
      case "review": {
        const closing = c.stage === "CLOSE_REQUESTED";
        if (!closing && !c.extendTo) throw new BadRequest("Không có đề nghị nào đang chờ duyệt");
        const what = closing ? "đóng hồ sơ" : "gia hạn";
        if (body.approve) {
          data = closing ? { stage: "LOST", reviewedAt: new Date() } : { dueAt: c.extendTo, extendTo: null, extendReason: null, reviewedAt: new Date() };
          note = { kind: "REVIEW", text: `Duyệt ${what}${body.text ? `: ${body.text}` : ""}` };
        } else {
          if (!body.text || !body.due) throw new BadRequest("Không duyệt thì phải ghi chỉ đạo và hạn");
          data = {
            ...(closing ? { stage: "CARING", lostReason: null, lostNote: null } : { extendTo: null, extendReason: null }),
            directive: body.text,
            directiveDue: body.due,
            directiveDone: null,
            reviewedAt: new Date(),
          };
          note = { kind: "REVIEW", text: `Không duyệt ${what}. Chỉ đạo: ${body.text} (hạn ${vn(body.due)})` };
        }
        break;
      }
      case "directive":
        data = { directive: body.text, directiveDue: body.due, directiveDone: null };
        note = { kind: "DIRECTIVE", text: `Chỉ đạo: ${body.text} (hạn ${vn(body.due)})` };
        break;
      case "reopen":
        if (c.stage !== "LOST") throw new BadRequest("Chỉ mở lại hồ sơ đã đóng");
        data = { stage: "CARING", lostReason: null, lostNote: null };
        note = { kind: "REVIEW", text: `Mở lại: ${body.text}` };
        break;
      case "linkOrder": {
        // Bỏ trống mã = đơn khớp tự động không phải của khách này ("NONE" không trùng id nào).
        if (!body.orderCode) {
          data = { orderId: "NONE" };
          note = { kind: "REVIEW", text: "Bỏ đơn khớp tự động: không phải đơn của khách này" };
          break;
        }
        const order = await prisma.order.findUnique({ where: { orderCode: body.orderCode }, select: { id: true, totalValue: true } });
        if (!order || Number(order.totalValue) <= 0) throw new BadRequest("Không tìm thấy đơn, hoặc là đơn mẫu (giá trị 0)");
        data = { orderId: order.id };
        note = { kind: "REVIEW", text: `Gắn đơn ${body.orderCode}` };
        break;
      }
      case "reassign": {
        const to = await prisma.user.findUnique({ where: { id: body.employeeId }, select: { name: true, role: true, active: true } });
        if (!to || to.role !== "SALES" || !to.active) throw new BadRequest("Nhân viên không hợp lệ");
        data = { employeeId: body.employeeId };
        note = { kind: "REVIEW", text: `Chuyển người phụ trách sang ${to.name}` };
        break;
      }
    }

    await prisma.$transaction([
      prisma.newCustomer.update({ where: { id: c.id }, data }),
      prisma.newCustomerNote.create({ data: { ...note, newCustomerId: c.id, authorId: session.user.id } }),
    ]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return fail(err, "new-customers/[id] PATCH error");
  }
}
