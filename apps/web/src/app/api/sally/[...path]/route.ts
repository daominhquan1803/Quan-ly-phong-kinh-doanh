import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@hoanggia/db";
import { UnauthorizedError } from "@/lib/rbac";
import { isOverdue, vnDay } from "@/lib/tasks";
import { ASSIGNEE_WHERE, TaskError, createTask, errorResponse, listInclude, newTaskSchema, periodRange, statsByPerson } from "@/lib/tasks-server";

// API cho Sally (AI): CHỈ tạo việc và đọc. Không có đường sửa, duyệt, hủy hay xóa — giữ nguyên như vậy.
export const dynamic = "force-dynamic";

const DAILY_CREATE_LIMIT = 50;

function checkKey(req: NextRequest) {
  const expected = Buffer.from(process.env.SALLY_API_KEY ?? "");
  const got = Buffer.from(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "");
  if (expected.length < 24 || got.length !== expected.length || !timingSafeEqual(expected, got))
    throw new UnauthorizedError("Sai hoặc thiếu khóa API");
}

type Params = { params: { path: string[] } };

/** Xác thực + ghi nhật ký mọi lần gọi, kể cả sai khóa. */
async function handle(req: NextRequest, run: () => Promise<{ res: NextResponse; detail?: string }>) {
  let res: NextResponse;
  let detail: string | undefined;
  try {
    checkKey(req);
    ({ res, detail } = await run());
  } catch (err) {
    res = errorResponse(err);
    detail = err instanceof Error ? err.message.slice(0, 200) : undefined;
  }
  await prisma.apiAccessLog
    .create({ data: { client: "sally", method: req.method, path: (req.nextUrl.pathname + req.nextUrl.search).slice(0, 300), status: res.status, detail } })
    .catch((err) => console.error("api log error", err));
  return res;
}

const include = listInclude;
type Row = Prisma.TaskGetPayload<{ include: typeof include }>;

async function serialize(rows: Row[]) {
  // Đếm bằng chứng của bản báo mới nhất (file + link); không trả nội dung file.
  const reports = await prisma.taskReport.findMany({
    where: { taskId: { in: rows.map((r) => r.id) } },
    orderBy: { createdAt: "asc" },
    select: { taskId: true, result: true, amount: true, links: true, _count: { select: { files: true } } },
  });
  const latest = new Map(reports.map((r) => [r.taskId, r]));
  return rows.map((t) => {
    const r = latest.get(t.id);
    return {
      id: t.id,
      externalId: t.externalId,
      title: t.title,
      type: t.type,
      priority: t.priority,
      source: t.source,
      status: t.status,
      overdue: isOverdue(t),
      assignee: t.assignee,
      customer: t.customer?.customerName ?? null,
      dueAt: t.dueAt,
      submittedAt: t.submittedAt,
      approvedAt: t.approvedAt,
      result: r?.result ?? null,
      amount: r?.amount ? Number(r.amount) : null,
      evidenceCount: r ? r._count.files + r.links.length : 0,
      returnCount: t.reports.filter((x) => x.approved === false).length,
      returnNote: t.status === "RETURNED" ? t.reports[t.reports.length - 1]?.reviewNote ?? null : null,
    };
  });
}

export async function GET(req: NextRequest, { params }: Params) {
  return handle(req, async () => {
    const q = req.nextUrl.searchParams;
    const route = params.path.join("/");

    if (route === "staff") {
      const staff = await prisma.user.findMany({ where: ASSIGNEE_WHERE, select: { id: true, name: true }, orderBy: { name: "asc" } });
      return { res: NextResponse.json({ staff }) };
    }
    if (route === "summary") {
      const range = periodRange(q.get("period") ?? "week", q.get("date") ?? "");
      return { res: NextResponse.json({ ...range, people: await statsByPerson(range) }) };
    }
    if (route === "tasks") {
      const where: Prisma.TaskWhereInput = {};
      if (q.get("assignee")) where.assigneeId = q.get("assignee")!;
      if (q.get("status")) where.status = q.get("status") as Prisma.EnumTaskStatusFilter["equals"];
      // from/to là ngày giờ Việt Nam, tính theo hạn của việc.
      const day = (v: string) => {
        const d = new Date(`${v}T00:00:00+07:00`);
        if (Number.isNaN(d.getTime())) throw new TaskError("Ngày phải dạng YYYY-MM-DD");
        return d;
      };
      const from = q.get("from");
      const to = q.get("to");
      if (from || to) where.dueAt = { ...(from ? { gte: day(from) } : {}), ...(to ? { lt: new Date(day(to).getTime() + 86_400_000) } : {}) };
      const rows = await prisma.task.findMany({ where, include, orderBy: { dueAt: "desc" }, take: 300 });
      return { res: NextResponse.json({ tasks: await serialize(rows) }) };
    }
    throw new TaskError("Không có đường dẫn này", 404);
  });
}

const sallySchema = newTaskSchema.extend({ externalId: newTaskSchema.shape.title });

export async function POST(req: NextRequest, { params }: Params) {
  return handle(req, async () => {
    if (params.path.join("/") !== "tasks") throw new TaskError("Không có đường dẫn này", 404);
    const { externalId, ...input } = sallySchema.parse(await req.json());

    const existing = await prisma.task.findUnique({ where: { externalId }, select: { id: true } });
    if (existing) return { res: NextResponse.json({ id: existing.id, duplicate: true }), detail: existing.id };

    const midnight = new Date(`${vnDay()}T00:00:00+07:00`);
    const today = await prisma.task.count({ where: { source: "SALLY", createdAt: { gte: midnight } } });
    if (today >= DAILY_CREATE_LIMIT) throw new TaskError("Quá 50 việc tạo mới trong ngày", 429);
    const owner = await prisma.user.findFirst({ where: { role: "ADMIN", accessLevel: "FULL", active: true }, orderBy: { createdAt: "asc" }, select: { id: true } });
    if (!owner) throw new TaskError("Chưa có tài khoản trưởng phòng", 500);

    const { task, zaloLinked } = await createTask(input, { userId: owner.id, actorId: null, label: "Sally", source: "SALLY", externalId });
    return { res: NextResponse.json({ id: task.id, zaloLinked }, { status: 201 }), detail: task.id };
  });
}
