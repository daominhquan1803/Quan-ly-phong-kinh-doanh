import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@hoanggia/db";
import { requireSystemAdmin, UnauthorizedError, ForbiddenError } from "@/lib/rbac";
import { z } from "zod";

export const dynamic = "force-dynamic";

const updateUserSchema = z.object({
  name: z.string().trim().min(1, "Tên không được để trống").max(100).optional(),
  amisEmployeeCode: z.string().trim().max(50).optional().nullable(),
  quoteAssigneeCode: z.string().trim().max(50).optional().nullable(),
  role: z.enum(["ADMIN", "SALES"]).optional(),
  // Mức quyền của tài khoản quản trị: FULL quản trị hệ thống, OPERATOR Admin kinh doanh, VIEWER chỉ xem.
  accessLevel: z.enum(["FULL", "OPERATOR", "VIEWER"]).optional(),
  active: z.boolean().optional(),
  includeInSalesStats: z.boolean().optional(),
  notifyEmail: z.string().trim().email("Email nhận thông báo không hợp lệ").max(255).optional().nullable().or(z.literal("")),
  phone: z.string().trim().max(30).optional().nullable(),
  password: z.string().min(8, "Mật khẩu tối thiểu 8 ký tự").optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireSystemAdmin();
    const body = await req.json();
    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" }, { status: 400 });
    }

    const target = await prisma.user.findUnique({ where: { id: params.id } });
    if (!target) return NextResponse.json({ error: "Không tìm thấy nhân viên" }, { status: 404 });

    const data: {
      name?: string;
      amisEmployeeCode?: string | null;
      quoteAssigneeCode?: string | null;
      role?: "ADMIN" | "SALES";
      accessLevel?: "FULL" | "OPERATOR" | "VIEWER";
      active?: boolean;
      includeInSalesStats?: boolean;
      notifyEmail?: string | null;
      phone?: string | null;
      passwordHash?: string;
    } = {};

    if (parsed.data.amisEmployeeCode !== undefined) {
      const amisEmployeeCode = parsed.data.amisEmployeeCode?.trim() || null;
      if (amisEmployeeCode) {
        const dup = await prisma.user.findUnique({ where: { amisEmployeeCode } });
        if (dup && dup.id !== params.id) {
          return NextResponse.json({ error: `Mã AMIS "${amisEmployeeCode}" đã gán cho nhân viên khác` }, { status: 409 });
        }
      }
      data.amisEmployeeCode = amisEmployeeCode;
    }

    if (parsed.data.quoteAssigneeCode !== undefined) {
      const quoteAssigneeCode = parsed.data.quoteAssigneeCode?.trim() || null;
      if (quoteAssigneeCode) {
        const dup = await prisma.user.findUnique({ where: { quoteAssigneeCode } });
        if (dup && dup.id !== params.id) {
          return NextResponse.json(
            { error: `Mã Báo giá "${quoteAssigneeCode}" đã gán cho nhân viên khác` },
            { status: 409 }
          );
        }
      }
      data.quoteAssigneeCode = quoteAssigneeCode;
    }

    if (parsed.data.name !== undefined) data.name = parsed.data.name;
    if (parsed.data.role !== undefined) data.role = parsed.data.role;
    if (parsed.data.accessLevel !== undefined) data.accessLevel = parsed.data.accessLevel;
    if (parsed.data.active !== undefined) data.active = parsed.data.active;
    if (parsed.data.includeInSalesStats !== undefined) data.includeInSalesStats = parsed.data.includeInSalesStats;
    if (parsed.data.notifyEmail !== undefined) data.notifyEmail = parsed.data.notifyEmail?.trim() || null;
    if (parsed.data.phone !== undefined) data.phone = parsed.data.phone?.trim() || null;
    if (parsed.data.password) data.passwordHash = await bcrypt.hash(parsed.data.password, 10);

    // Không cho phép thao tác làm hệ thống mất hết quản trị viên đang hoạt động
    // (vd hạ quyền hoặc khoá nốt người quản trị cuối cùng) — tránh tự khoá cả hệ thống.
    const resultingRole = parsed.data.role ?? target.role;
    const resultingActive = parsed.data.active ?? target.active;
    // "Quản trị" ở đây = quản trị hệ thống (ADMIN mức FULL) — Admin kinh doanh / chỉ xem không quản lý được nhân viên.
    const resultingLevel = parsed.data.accessLevel ?? target.accessLevel;
    const wasActiveAdmin = target.role === "ADMIN" && target.active && target.accessLevel === "FULL";
    const willBeActiveAdmin = resultingRole === "ADMIN" && resultingActive && resultingLevel === "FULL";
    if (wasActiveAdmin && !willBeActiveAdmin) {
      const otherActiveAdmins = await prisma.user.count({
        where: { role: "ADMIN", accessLevel: "FULL", active: true, id: { not: params.id } },
      });
      if (otherActiveAdmins === 0) {
        return NextResponse.json(
          { error: "Không thể thực hiện — hệ thống cần còn ít nhất 1 quản trị hệ thống đang hoạt động" },
          { status: 400 }
        );
      }
    }

    const user = await prisma.user.update({
      where: { id: params.id },
      data,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        accessLevel: true,
        active: true,
        amisEmployeeCode: true,
        quoteAssigneeCode: true,
        includeInSalesStats: true,
        notifyEmail: true,
        phone: true,
      },
    });

    return NextResponse.json({ user });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
    console.error("admin/users/[id] PATCH error", err);
    return NextResponse.json({ error: "Không cập nhật được nhân viên" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await requireSystemAdmin();

    if (session.user.id === params.id) {
      return NextResponse.json({ error: "Không thể tự xoá tài khoản đang đăng nhập" }, { status: 400 });
    }

    const target = await prisma.user.findUnique({ where: { id: params.id } });
    if (!target) return NextResponse.json({ error: "Không tìm thấy nhân viên" }, { status: 404 });

    if (target.role === "ADMIN" && target.active) {
      const otherActiveAdmins = await prisma.user.count({
        where: { role: "ADMIN", accessLevel: "FULL", active: true, id: { not: params.id } },
      });
      if (otherActiveAdmins === 0) {
        return NextResponse.json(
          { error: "Không thể xoá — hệ thống cần còn ít nhất 1 quản trị viên đang hoạt động" },
          { status: 400 }
        );
      }
    }

    try {
      await prisma.user.delete({ where: { id: params.id } });
    } catch (e) {
      // Lỗi khoá ngoại (P2003) — tài khoản còn dữ liệu liên quan (đơn hàng, công nợ, khách hàng
      // phụ trách, phiếu soạn hàng...) nên KHÔNG xoá được, tránh mất/mồ côi dữ liệu kinh doanh
      // thật. Dùng nút "Khoá" thay vì xoá cho tài khoản đã có lịch sử hoạt động.
      if (e && typeof e === "object" && "code" in e && e.code === "P2003") {
        return NextResponse.json(
          { error: "Không xoá được — tài khoản này còn dữ liệu liên quan (đơn hàng, công nợ, khách hàng phụ trách...). Dùng nút \"Khoá\" thay vì xoá." },
          { status: 409 }
        );
      }
      throw e;
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
    console.error("admin/users/[id] DELETE error", err);
    return NextResponse.json({ error: "Không xoá được nhân viên" }, { status: 500 });
  }
}
