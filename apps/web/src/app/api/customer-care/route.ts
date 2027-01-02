import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@hoanggia/db";
import { requireSession, UnauthorizedError } from "@/lib/rbac";
import { careLogSchema, normalizeCareLog } from "@/lib/customer-care";
import { canEditKey, ymdToDate } from "@/lib/key-account";
import { lostMessages } from "@/lib/customer-care-alerts";
import { openProblem } from "@/lib/customer-care-team";

export const dynamic = "force-dynamic";

/** Lịch sử chăm sóc của 1 khách (mới nhất trước). SALES chỉ xem khách của mình. */
export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const customerId = new URL(req.url).searchParams.get("customerId");
    if (!customerId) return NextResponse.json({ error: "Thiếu customerId" }, { status: 400 });
    const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { salesEmployeeId: true, keyAccounts: { where: { removedAt: null }, select: { id: true } } } });
    if (!customer || (session.user.role !== "ADMIN" && customer.salesEmployeeId !== session.user.id && !customer.keyAccounts.length)) {
      return NextResponse.json({ error: "Không tìm thấy khách hàng" }, { status: 404 });
    }
    const logs = await prisma.customerCareLog.findMany({
      where: { customerId },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: { employee: { select: { id: true, name: true } }, contact: { select: { name: true } }, photos: { select: { id: true } } },
    });
    return NextResponse.json({ logs });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    console.error("customer-care GET error", err);
    return NextResponse.json({ error: "Không tải được lịch sử chăm sóc" }, { status: 500 });
  }
}

/** Ghi nhanh 1 lần chăm sóc. SALES chỉ ghi cho khách của mình; ADMIN ghi cho mọi khách. */
export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const parsed = careLogSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" }, { status: 400 });
    }
    const customer = await prisma.customer.findUnique({
      where: { id: parsed.data.customerId },
      select: { id: true, salesEmployeeId: true, keyAccounts: { where: { removedAt: null }, select: { id: true } } },
    });
    if (!customer || !canEditKey(session, customer.salesEmployeeId)) {
      return NextResponse.json({ error: "Không tìm thấy khách hàng" }, { status: 404 });
    }
    // Ảnh phải do chính người ghi tải lên và chưa gắn vào lần ghi nào.
    const photoIds = Array.from(new Set(parsed.data.photoIds));
    const own = await prisma.careLogPhoto.count({ where: { id: { in: photoIds }, uploaderId: session.user.id, logId: null } });
    if (own !== photoIds.length) return NextResponse.json({ error: "Ảnh đính kèm không hợp lệ, hãy tải lại ảnh" }, { status: 400 });
    // Chặn dùng lại ảnh: trùng từng byte với ảnh của lần ghi trước (của bất kỳ ai). So cỡ trước nên gần như không phải đọc data.
    // ponytail: chỉ bắt ảnh trùng hệt; chụp lại cùng đoạn chat thì lọt — dựa vào kiểm tra chéo.
    const [used] = await prisma.$queryRaw<{ customerName: string; createdAt: Date }[]>`
      SELECT c."customerName", l."createdAt"
      FROM care_log_photos n
      JOIN care_log_photos o ON o."sizeBytes" = n."sizeBytes" AND o."logId" IS NOT NULL AND o.data = n.data
      JOIN customer_care_logs l ON l.id = o."logId"
      JOIN customers c ON c.id = l."customerId"
      WHERE n.id = ANY(${photoIds})
      ORDER BY l."createdAt" LIMIT 1`;
    if (used) {
      const day = used.createdAt.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" });
      return NextResponse.json({ error: `Ảnh này đã dùng cho lần chăm sóc ${used.customerName} ngày ${day}. Hãy bỏ ảnh đó và chụp ảnh liên lạc mới` }, { status: 400 });
    }
    const isKey = customer.keyAccounts.length > 0;
    const { nextAction, outcome, contactId } = parsed.data;
    const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
    // Báo cáo tiến độ: chỉ khi đang có vấn đề mở; không phải lần chăm sóc nên không đòi người liên hệ / việc tiếp theo.
    const progress = outcome === "IN_PROGRESS";
    if (progress) {
      const history = await prisma.customerCareLog.findMany({ where: { customerId: customer.id }, orderBy: { createdAt: "desc" }, select: { outcome: true } });
      if (!openProblem(history)) return bad("Khách không còn vấn đề đang mở");
    }
    if (isKey && !progress) {
      if (!nextAction) return bad("Khách trọng điểm: nhập việc tiếp theo và hạn");
      if (outcome !== "NO_CONTACT") {
        if (!contactId) return bad("Khách trọng điểm: chọn người đã liên hệ");
        if (!parsed.data.note?.trim()) return bad("Khách trọng điểm: ghi nội dung trao đổi");
      }
    }
    if (contactId && !(await prisma.customerContact.count({ where: { id: contactId, customerId: customer.id } }))) return bad("Người liên hệ không thuộc khách này");
    const data = normalizeCareLog(parsed.data, new Date());
    if (isKey && !progress) data.followUpAt = ymdToDate(nextAction!.dueDate);
    const log = await prisma.$transaction(async (tx) => {
      const created = await tx.customerCareLog.create({ data: { ...data, employeeId: session.user.id, photos: { connect: photoIds.map((id) => ({ id })) } } });
      if (isKey && !progress) await tx.keyAction.create({ data: { customerId: customer.id, content: nextAction!.content, assigneeId: session.user.id, dueDate: ymdToDate(nextAction!.dueDate) } });
      return created;
    });
    if (log.outcome === "LOST") {
      // Mất khách: báo trưởng phòng NGAY (Zalo bot gửi trong ~1 phút). Lỗi báo không làm hỏng việc ghi.
      try {
        const [c, managers] = await Promise.all([
          prisma.customer.findUnique({ where: { id: log.customerId }, select: { customerCode: true, customerName: true } }),
          prisma.user.findMany({ where: { role: "ADMIN", accessLevel: "FULL", active: true }, select: { id: true } }),
        ]);
        if (c && managers.length) {
          await prisma.notification.createMany({ data: lostMessages(managers.map((m) => m.id), log.customerId, log.id, c, session.user.name ?? "NVKD", log.note) });
        }
      } catch (e) {
        console.error("customer-care LOST notify error", e);
      }
    }
    return NextResponse.json({ log }, { status: 201 });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    console.error("customer-care POST error", err);
    return NextResponse.json({ error: "Không lưu được ghi chú chăm sóc" }, { status: 500 });
  }
}
