import { NextRequest, NextResponse } from "next/server";
import { prisma, setLineStock, cancelPoLines, restoreCancellation, CANCEL_REASONS, CANCEL_SOURCES, STOCK_STATUSES } from "@hoanggia/db";
import { requireSession, scopeByOwner, UnauthorizedError } from "@/lib/rbac";

export const dynamic = "force-dynamic";

// Đơn tồn và huỷ hàng. Cùng quyền với "Kết thúc đơn": SALES chỉ đụng đơn của mình, ADMIN mọi đơn;
// tài khoản VIEWER bị middleware chặn ghi.

const LINE_SELECT = {
  id: true,
  poCode: true,
  poDate: true,
  customerCode: true,
  itemCode: true,
  itemName: true,
  statusRaw: true,
  poQuantity: true,
  totalDeliveredQty: true,
  remainingQty: true,
  remainingValue: true,
  isStock: true,
  stockByName: true,
  stockAt: true,
  stockNote: true,
  stockNextDate: true,
  stockNextQty: true,
  cancelledQty: true,
  salesEmployee: { select: { name: true } },
  deliveryEvents: { select: { eventDate: true }, orderBy: { eventDate: "desc" }, take: 1 },
} as const;

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const scope = scopeByOwner(session, "salesEmployeeId");
    const view = req.nextUrl.searchParams.get("view");

    if (view === "cancelled") {
      const cancellations = await prisma.poLineCancellation.findMany({
        where: { line: scope },
        include: { line: { select: { poCode: true, customerCode: true, itemCode: true, itemName: true, salesEmployee: { select: { name: true } } } } },
        orderBy: { createdAt: "desc" },
      });
      return NextResponse.json({ cancellations });
    }

    const poCode = req.nextUrl.searchParams.get("poCode")?.trim();
    if (view !== "stock" && !poCode) return NextResponse.json({ error: "Thiếu Số PO" }, { status: 400 });
    const lines = await prisma.poTrackingLine.findMany({
      where: { ...scope, ...(view === "stock" ? { isStock: true, NOT: { statusRaw: "Kết thúc" } } : { poCode }) },
      select: LINE_SELECT,
      orderBy: [{ poDate: "asc" }, { naturalKey: "asc" }],
    });
    return NextResponse.json({ lines });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    console.error("shipping-status/line-state GET error", err);
    return NextResponse.json({ error: "Không tải được dữ liệu" }, { status: 500 });
  }
}

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 300) : "");
const has = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const scope = scopeByOwner(session, "salesEmployeeId");
    const actor = { userId: session.user.id, name: session.user.name ?? session.user.email ?? "—" };
    const body = await req.json();

    if (body.action === "restore" || body.action === "stockStatus") {
      const id = text(body.cancellationId);
      const row = id ? await prisma.poLineCancellation.findFirst({ where: { id, line: scope }, select: { id: true } }) : null;
      if (!row) return bad("Không tìm thấy lần huỷ này hoặc không có quyền thao tác", 404);
      if (body.action === "restore") {
        if (!(await restoreCancellation(id, actor))) return bad("Lần huỷ này đã được khôi phục");
      } else {
        if (!has(STOCK_STATUSES, body.stockStatus)) return bad("Trạng thái hàng dư không hợp lệ");
        await prisma.poLineCancellation.update({ where: { id }, data: { stockStatus: body.stockStatus } });
      }
      return NextResponse.json({ ok: true });
    }

    const raw: { lineId?: unknown; qty?: unknown }[] = Array.isArray(body.items) ? body.items : [];
    if (raw.some((i) => i?.qty != null && !(typeof i.qty === "number" && i.qty > 0))) return bad("Số lượng phải là số lớn hơn 0");
    const items = raw.map((i) => ({ lineId: text(i?.lineId), qty: i?.qty as number | undefined })).filter((i) => i.lineId);
    const allowed = await prisma.poTrackingLine.findMany({ where: { ...scope, id: { in: items.map((i) => i.lineId) } }, select: { id: true } });
    if (!items.length || allowed.length !== items.length) return bad("Chưa chọn dòng hàng hoặc không có quyền thao tác", 404);
    const note = text(body.note);

    if (body.action === "stock" || body.action === "unstock") {
      const stock = body.action === "stock";
      if (stock && note.length < 5) return bad("Cần ghi chú đơn tồn (ít nhất 5 ký tự)");
      let next = null;
      if (stock && body.nextDate) {
        const date = new Date(`${text(body.nextDate)}T00:00:00+07:00`);
        if (Number.isNaN(date.getTime())) return bad("Ngày hẹn lấy hàng không hợp lệ");
        next = { date, qty: Object.fromEntries(items.map((i) => [i.lineId, i.qty])) };
      }
      const count = await setLineStock(items.map((i) => i.lineId), stock, actor, note || null, next);
      return NextResponse.json({ ok: true, count });
    }

    if (body.action === "cancel") {
      if (!has(CANCEL_REASONS, body.reason) || !has(CANCEL_SOURCES, body.source)) return bad("Chọn lý do và nguồn huỷ");
      if (body.reason === "KHAC" && note.length < 5) return bad('Lý do "Khác" cần ghi chú (ít nhất 5 ký tự)');
      const result = await cancelPoLines(items, { reason: body.reason, source: body.source, note: note || null }, actor);
      if (!result.count) return bad(result.errors.join("; ") || "Không huỷ được dòng nào");
      return NextResponse.json({ ok: true, ...result });
    }

    return bad("Thao tác không hợp lệ");
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    console.error("shipping-status/line-state POST error", err);
    return NextResponse.json({ error: "Không cập nhật được" }, { status: 500 });
  }
}
