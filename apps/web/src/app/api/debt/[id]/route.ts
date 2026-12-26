import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@hoanggia/db";
import { isSystemAdmin, requireSession,UnauthorizedError, ForbiddenError } from "@/lib/rbac";
import { z } from "zod";
import { fallbackExpectedDate, needsApproval } from "@/lib/debt-expected-date";

export const dynamic = "force-dynamic";

/** input type="date" gửi lên chuỗi "yyyy-mm-dd" — new Date("yyyy-mm-dd") của JS hiểu chuỗi này
 * là NỬA ĐÊM UTC (theo chuẩn ECMA-262), không phải nửa đêm giờ Việt Nam như mọi nơi khác trong
 * app đang lưu (vd parseExcelDate). Dựng Date từ 3 số riêng để luôn ra đúng nửa đêm theo múi giờ
 * hệ thống (server đặt TZ=Asia/Ho_Chi_Minh) — nhất quán với cách lưu ngày ở các chỗ khác. */
function parseDateOnlyLocal(s: string): Date | null {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

// 1 schema chung cho cả 2 vai trò (dueDate/note optional) — quyền ghi thật sự được chặn bên
// dưới theo isAdmin khi áp dữ liệu, không phải ở bước parse này.
const updateSchema = z.object({
  expectedPaymentDate: z.string().nullable(),
  dueDate: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  salesEmployeeId: z.string().nullable().optional(),
});

/** NVKD tự điền ngày dự kiến thanh toán cho hoá đơn của chính mình -> dùng tính Kế hoạch thu.
 * ADMIN sửa được thêm hạn thanh toán/ghi chú (vd sửa lại hạn thanh toán từ file gốc nếu sai). */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await requireSession();
    const invoice = await prisma.debtInvoice.findUnique({ where: { id: params.id } });
    if (!invoice) return NextResponse.json({ error: "Không tìm thấy hoá đơn" }, { status: 404 });
    if (session.user.role !== "ADMIN" && invoice.salesEmployeeId !== session.user.id) {
      throw new ForbiddenError("Không có quyền sửa công nợ này");
    }

    const body = await req.json();
    const isAdmin = session.user.role === "ADMIN";
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Dữ liệu không hợp lệ" }, { status: 400 });

    const nextExpectedPaymentDate = parsed.data.expectedPaymentDate
      ? parseDateOnlyLocal(parsed.data.expectedPaymentDate)
      : null;
    // NVKD chỉ được điền ngày dự kiến LẦN ĐẦU; sau đó chỉ ADMIN sửa được, tránh tự đổi ngày để né
    // trượt kế hoạch thu. Gửi lại đúng ngày đang có thì cho qua để không báo lỗi oan khi blur.
    if (
      !isAdmin &&
      invoice.expectedPaymentDate &&
      nextExpectedPaymentDate?.getTime() !== invoice.expectedPaymentDate.getTime()
    ) {
      throw new ForbiddenError("Chỉ quản trị viên được đổi ngày dự kiến thanh toán đã điền");
    }

    const data: {
      expectedPaymentDate: Date | null;
      dueDate?: Date | null;
      note?: string | null;
      salesEmployeeId?: string | null;
      pendingExpectedDate?: Date | null;
    } = {
      expectedPaymentDate: nextExpectedPaymentDate,
    };
    // Gửi lại đúng ngày đang có thì không đụng tới yêu cầu đang chờ duyệt.
    if (nextExpectedPaymentDate?.getTime() !== invoice.expectedPaymentDate?.getTime()) {
      const dueDate = invoice.dueDate;
      if (nextExpectedPaymentDate && dueDate && !isSystemAdmin(session) && needsApproval(nextExpectedPaymentDate, dueDate)) {
        data.expectedPaymentDate = fallbackExpectedDate(dueDate);
        data.pendingExpectedDate = nextExpectedPaymentDate;
      } else {
        data.pendingExpectedDate = null;
      }
    }
    if (isAdmin && parsed.data.dueDate !== undefined) {
      const dueDate = parsed.data.dueDate ? parseDateOnlyLocal(parsed.data.dueDate) : null;
      // Ô ngày gửi lại giá trị cũ khi rời ô: chỉ chặn khi thực sự đổi.
      if (dueDate?.getTime() !== invoice.dueDate?.getTime() && !isSystemAdmin(session)) {
        throw new ForbiddenError("Chỉ quản trị hệ thống được đổi hạn thanh toán");
      }
      data.dueDate = dueDate;
    }
    if (isAdmin && parsed.data.note !== undefined) {
      data.note = parsed.data.note ?? null;
    }
    if (isAdmin && parsed.data.salesEmployeeId !== undefined) {
      data.salesEmployeeId = parsed.data.salesEmployeeId || null;
    }

    const updated = await prisma.debtInvoice.update({ where: { id: params.id }, data });
    return NextResponse.json({ invoice: updated });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
    console.error("debt/[id] PATCH error", err);
    return NextResponse.json({ error: "Không cập nhật được công nợ" }, { status: 500 });
  }
}

/** Quản trị hệ thống duyệt / không duyệt ngày hẹn đang chờ. Không duyệt thì giữ ngày theo hạn nợ. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await requireSession();
    if (!isSystemAdmin(session)) throw new ForbiddenError("Chỉ quản trị hệ thống được duyệt ngày hẹn thu");
    const parsed = z.object({ approve: z.boolean() }).safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "Dữ liệu không hợp lệ" }, { status: 400 });
    const invoice = await prisma.debtInvoice.findUnique({ where: { id: params.id }, select: { pendingExpectedDate: true } });
    if (!invoice?.pendingExpectedDate) return NextResponse.json({ error: "Không có ngày hẹn đang chờ duyệt" }, { status: 409 });
    await prisma.debtInvoice.update({
      where: { id: params.id },
      data: { pendingExpectedDate: null, ...(parsed.data.approve ? { expectedPaymentDate: invoice.pendingExpectedDate } : {}) },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
    console.error("debt/[id] POST error", err);
    return NextResponse.json({ error: "Không duyệt được ngày hẹn" }, { status: 500 });
  }
}

/** Xoá hoá đơn công nợ không thuộc phòng (file AMIS xuất cả hoá đơn của phòng/công ty khác) — chỉ
 * ADMIN. Hoá đơn đã có khoản Tiền về gắn vào thì KHÔNG xoá (xoá sẽ làm mất liên kết tiền thật):
 * phải chuyển các khoản đó về "chưa về" trước. Thư nhắc (DebtReminderLog) tự xoá theo (cascade).
 * Lưu ý: up lại đúng file hoá đơn cũ chứa hoá đơn này sẽ tạo lại nó. */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await requireSession();
    if (session.user.role !== "ADMIN") throw new ForbiddenError("Chỉ quản trị viên được xoá hoá đơn");
    const invoice = await prisma.debtInvoice.findUnique({
      where: { id: params.id },
      select: { id: true, _count: { select: { allocations: true } } },
    });
    if (!invoice) return NextResponse.json({ error: "Không tìm thấy hoá đơn" }, { status: 404 });
    if (invoice._count.allocations > 0) {
      return NextResponse.json(
        { error: `Hoá đơn đang có ${invoice._count.allocations} khoản tiền về gắn vào — bấm "Chưa về" cho từng khoản ở nút Tiền về trước khi xoá.` },
        { status: 409 }
      );
    }
    await prisma.debtInvoice.delete({ where: { id: params.id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
    console.error("debt/[id] DELETE error", err);
    return NextResponse.json({ error: "Không xoá được hoá đơn" }, { status: 500 });
  }
}
