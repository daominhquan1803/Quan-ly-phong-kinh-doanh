import { NextResponse } from "next/server";
import { prisma } from "@hoanggia/db";
import { requireSession, UnauthorizedError } from "@/lib/rbac";
import { matchFirstOrder, viewOf } from "@/lib/new-customer";
import { loadOrdersFor, syncNewCustomers } from "@/lib/new-customer-data";

export const dynamic = "force-dynamic";

/** Mọi người đăng nhập đều xem được. Mở danh sách thì nạp luôn khách mới từ Kế hoạch tuần. */
export async function GET() {
  try {
    await requireSession();
    await syncNewCustomers();
    const customers = await prisma.newCustomer.findMany({
      orderBy: { contactedAt: "desc" },
      include: {
        employee: { select: { name: true } },
        notes: { where: { kind: "NOTE" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true, text: true } },
      },
    });
    const orders = await loadOrdersFor(customers);
    const rows = customers.map(({ notes, employee, ...c }) => {
      const order = matchFirstOrder(c, orders);
      return { ...c, employeeName: employee.name, lastNote: notes[0] ?? null, order, ...viewOf(c, order) };
    });
    const employees = await prisma.user.findMany({ where: { role: "SALES", active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
    return NextResponse.json({ rows, employees });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    console.error("new-customers GET error", err);
    return NextResponse.json({ error: "Không tải được danh sách khách hàng mới" }, { status: 500 });
  }
}
