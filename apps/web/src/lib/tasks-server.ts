import { NextResponse } from "next/server";
import { Prisma, prisma } from "@hoanggia/db";
import { z } from "zod";
import { ForbiddenError, UnauthorizedError } from "@/lib/rbac";
import { TYPE_LABEL, addToStat, emptyStat, vnDay, type TaskStat } from "@/lib/tasks";

/** Lỗi nghiệp vụ trả thẳng cho người dùng. */
export class TaskError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function errorResponse(err: unknown) {
  if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
  if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
  if (err instanceof TaskError) return NextResponse.json({ error: err.message }, { status: err.status });
  if (err instanceof z.ZodError) return NextResponse.json({ error: err.issues[0]?.message ?? "Dữ liệu không hợp lệ" }, { status: 400 });
  console.error("tasks api error", err);
  return NextResponse.json({ error: "Có lỗi, thử lại sau" }, { status: 500 });
}

/** Người nhận việc: đang làm, không phải quản trị hệ thống, không phải tài khoản chỉ xem. */
export const ASSIGNEE_WHERE: Prisma.UserWhereInput = {
  active: true,
  OR: [{ role: "SALES" }, { role: "ADMIN", accessLevel: "OPERATOR" }],
};

export const newTaskSchema = z.object({
  title: z.string().trim().min(1, "Thiếu tiêu đề").max(200),
  description: z.string().trim().max(4000).optional().nullable(),
  criteria: z.string().trim().min(1, "Thiếu tiêu chí hoàn thành").max(2000),
  type: z.enum(["CARE", "DEBT", "QUOTE", "QC", "LEAD", "OTHER"]),
  priority: z.enum(["NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
  assigneeId: z.string().min(1, "Chọn người làm"),
  customerId: z.string().optional().nullable(),
  dueAt: z.coerce.date({ errorMap: () => ({ message: "Thiếu hạn hoàn thành" }) }),
});
export type NewTask = z.infer<typeof newTaskSchema>;

export const fmtDue = (d: Date) =>
  new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);

export const taskLink = (id: string) => `/giao-viec?id=${id}`;

/** Lỗi ghi thông báo không được làm hỏng thao tác chính. */
export async function notifyTask(userId: string, type: "TASK_ASSIGNED" | "TASK_RETURNED", taskId: string, title: string, message: string) {
  try {
    await prisma.notification.create({ data: { userId, type, title, message, link: taskLink(taskId) } });
  } catch (err) {
    console.error("task notify error", err);
  }
}

export async function createTask(
  input: NewTask,
  by: { userId: string; label: string; actorId: string | null; source: "MANAGER" | "SALLY"; externalId?: string }
) {
  const assignee = await prisma.user.findFirst({ where: { AND: [{ id: input.assigneeId }, ASSIGNEE_WHERE] }, select: { id: true, zaloChatId: true } });
  if (!assignee) throw new TaskError("Người làm không hợp lệ");
  if (input.customerId && !(await prisma.customer.findUnique({ where: { id: input.customerId }, select: { id: true } })))
    throw new TaskError("Không tìm thấy khách hàng");
  if (input.dueAt.getTime() <= Date.now()) throw new TaskError("Hạn hoàn thành phải ở tương lai");

  const task = await prisma.task.create({
    data: {
      ...input,
      description: input.description || null,
      customerId: input.customerId || null,
      source: by.source,
      externalId: by.externalId,
      createdById: by.userId,
      // Giao với hạn dưới 24h: tin "Việc mới" đã đủ, không nhắc "còn 24h" nữa.
      dueSoonSentAt: input.dueAt.getTime() - Date.now() <= 86_400_000 ? new Date() : null,
      events: { create: { action: "CREATE", toStatus: "NEW", actorId: by.actorId, actorLabel: by.label } },
    },
  });
  await notifyTask(
    task.assigneeId,
    "TASK_ASSIGNED",
    task.id,
    `Việc mới: ${task.title}`,
    `Loại: ${TYPE_LABEL[task.type]}. Hạn: ${fmtDue(task.dueAt)}. Cần đạt: ${task.criteria}`.slice(0, 500)
  );
  return { task, zaloLinked: !!assignee.zaloChatId };
}

export const listInclude = {
  assignee: { select: { id: true, name: true } },
  customer: { select: { id: true, customerName: true } },
  reports: { select: { approved: true, amount: true, reviewNote: true, createdAt: true }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.TaskInclude;

type ListRow = Prisma.TaskGetPayload<{ include: typeof listInclude }>;

export function toListItem(t: ListRow) {
  const last = t.reports[t.reports.length - 1];
  return {
    id: t.id,
    title: t.title,
    type: t.type,
    priority: t.priority,
    source: t.source,
    status: t.status,
    assignee: t.assignee,
    customer: t.customer && { id: t.customer.id, name: t.customer.customerName },
    dueAt: t.dueAt,
    submittedAt: t.submittedAt,
    returnNote: t.status === "RETURNED" ? last?.reviewNote ?? null : null,
  };
}

/** "week" (Thứ 2 → Chủ nhật) hoặc "month" chứa ngày `date` (giờ VN). */
export function periodRange(period: string, date: string): { from: Date; to: Date } {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) ? date : vnDay();
  const at = (d: Date) => new Date(d.getTime() - 7 * 3600_000);
  const base = new Date(`${day}T00:00:00Z`);
  if (period === "month") {
    const y = base.getUTCFullYear();
    const m = base.getUTCMonth();
    return { from: at(new Date(Date.UTC(y, m, 1))), to: at(new Date(Date.UTC(y, m + 1, 1))) };
  }
  const monday = base.getTime() - ((base.getUTCDay() + 6) % 7) * 86_400_000;
  return { from: at(new Date(monday)), to: at(new Date(monday + 7 * 86_400_000)) };
}

export interface PersonStat extends TaskStat {
  id: string;
  name: string;
  openOverdue: number;
}

export async function statsByPerson(range: { from: Date; to: Date }, type?: string): Promise<PersonStat[]> {
  const typeWhere = type && type in TYPE_LABEL ? { type: type as keyof typeof TYPE_LABEL } : {};
  const [people, inPeriod, overdue] = await Promise.all([
    prisma.user.findMany({ where: ASSIGNEE_WHERE, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.task.findMany({ where: { ...typeWhere, dueAt: { gte: range.from, lt: range.to } }, include: listInclude }),
    prisma.task.groupBy({
      by: ["assigneeId"],
      where: { ...typeWhere, status: { in: ["NEW", "IN_PROGRESS", "RETURNED"] }, dueAt: { lt: new Date() } },
      _count: { _all: true },
    }),
  ]);
  return people.map((p) => {
    const stat = emptyStat();
    for (const t of inPeriod) {
      if (t.assigneeId !== p.id) continue;
      addToStat(stat, { ...t, submissions: t.reports.length, returns: t.reports.filter((r) => r.approved === false).length });
    }
    return { ...p, ...stat, openOverdue: overdue.find((o) => o.assigneeId === p.id)?._count._all ?? 0 };
  });
}
