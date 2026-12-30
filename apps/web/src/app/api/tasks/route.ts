import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@hoanggia/db";
import { canViewAllTasks, requireSession, requireSystemAdmin } from "@/lib/rbac";
import { ASSIGNEE_WHERE, createTask, errorResponse, listInclude, newTaskSchema, periodRange, toListItem } from "@/lib/tasks-server";

export const dynamic = "force-dynamic";

/** scope=mine (mặc định) | all (trưởng phòng, tài khoản chỉ xem). meta=1: kèm danh sách người làm + khách để giao việc. */
export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const viewAll = canViewAllTasks(session);
    const q = req.nextUrl.searchParams;

    if (q.get("meta")) {
      if (!viewAll) return NextResponse.json({ staff: [], customers: [] });
      const [staff, customers] = await Promise.all([
        prisma.user.findMany({ where: ASSIGNEE_WHERE, select: { id: true, name: true, zaloChatId: true }, orderBy: { name: "asc" } }),
        prisma.customer.findMany({ select: { id: true, customerName: true, customerCode: true }, orderBy: { customerName: "asc" } }),
      ]);
      return NextResponse.json({ staff: staff.map((s) => ({ id: s.id, name: s.name, zalo: !!s.zaloChatId })),
        // Kèm mã khách để phân biệt tên trùng nhau.
        customers: customers.map((c) => ({ id: c.id, name: `${c.customerName} [${c.customerCode}]` })),
      });
    }

    const all = viewAll && q.get("scope") === "all";
    const where: Prisma.TaskWhereInput = all ? {} : { assigneeId: session.user.id };
    if (all) {
      if (q.get("person")) where.assigneeId = q.get("person")!;
      if (q.get("status")) where.status = q.get("status") as Prisma.EnumTaskStatusFilter["equals"];
      if (q.get("type")) where.type = q.get("type") as Prisma.EnumTaskTypeFilter["equals"];
      if (q.get("period")) {
        const { from, to } = periodRange(q.get("period")!, q.get("date") ?? "");
        where.dueAt = { gte: from, lt: to };
      }
    } else {
      // Việc của tôi: ẩn việc đã hủy / đã duyệt quá 30 ngày cho gọn.
      where.OR = [
        { status: { in: ["NEW", "IN_PROGRESS", "SUBMITTED", "RETURNED"] } },
        { status: "APPROVED", approvedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
      ];
    }
    // ponytail: chưa phân trang; quá 500 việc thì lọc theo kỳ.
    const rows = await prisma.task.findMany({ where, include: listInclude, orderBy: { dueAt: all ? "desc" : "asc" }, take: 500 });
    return NextResponse.json({ tasks: rows.map(toListItem) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSystemAdmin();
    const input = newTaskSchema.parse(await req.json());
    const { task, zaloLinked } = await createTask(input, {
      userId: session.user.id,
      actorId: session.user.id,
      label: session.user.name ?? "Trưởng phòng",
      source: "MANAGER",
    });
    return NextResponse.json({ id: task.id, zaloLinked }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
