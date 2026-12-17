import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@hoanggia/db";
import { z } from "zod";
import { isSystemAdmin, requireSession } from "@/lib/rbac";
import { MAX_TASK_FILES, UNKNOWN_DATE_REASON, allowedFrom, evidenceError, hasUnknownPhoto, needsPhotoDate, photoDateFlag, vnDay, type TaskAction } from "@/lib/tasks";
import { TaskError, errorResponse, fmtDue, notifyTask } from "@/lib/tasks-server";

export const dynamic = "force-dynamic";

const detailInclude = {
  assignee: { select: { id: true, name: true } },
  createdBy: { select: { name: true } },
  customer: { select: { id: true, customerName: true } },
  reports: {
    orderBy: { createdAt: "desc" },
    include: { files: { select: { id: true, fileName: true, mimeType: true, takenDate: true, dateFlag: true } } },
  },
  events: { orderBy: { createdAt: "asc" } },
} satisfies Prisma.TaskInclude;

async function load(id: string) {
  const session = await requireSession();
  const task = await prisma.task.findUnique({ where: { id }, include: detailInclude });
  const manager = isSystemAdmin(session);
  const mine = task?.assigneeId === session.user.id;
  if (!task || (!manager && !mine)) throw new TaskError("Không tìm thấy việc", 404);
  return { session, task, manager, mine };
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const { task, manager, mine } = await load(params.id);
    const customer = task.customer && { name: task.customer.customerName };
    return NextResponse.json({ task: { ...task, customer }, manager, mine });
  } catch (err) {
    return errorResponse(err);
  }
}

const reason = z.string().trim().min(1, "Phải ghi lý do").max(1000);
const futureDate = z.coerce.date().refine((d) => d.getTime() > Date.now(), "Hạn mới phải ở tương lai");
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }),
  z.object({
    action: z.literal("submit"),
    result: z.string().max(4000),
    amount: z.number().int().min(0).max(1e13).nullable().default(null),
    links: z.array(z.string().trim().max(1000)).max(10).default([]),
    fileIds: z.array(z.string()).max(MAX_TASK_FILES, `Tối đa ${MAX_TASK_FILES} file`).default([]),
  }),
  z.object({ action: z.literal("approve"), note: z.string().trim().max(1000).optional() }),
  z.object({ action: z.literal("return"), note: reason, dueAt: futureDate.optional() }),
  z.object({ action: z.literal("cancel"), note: reason }),
  z.object({
    action: z.literal("edit"),
    title: z.string().trim().min(1).max(200),
    criteria: z.string().trim().min(1).max(2000),
    dueAt: z.coerce.date(),
  }),
]);

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const { session, task, manager, mine } = await load(params.id);
    const body = bodySchema.parse(await req.json());
    const action: TaskAction = body.action;
    if (action === "start" || action === "submit") {
      if (!mine) throw new TaskError("Chỉ người được giao làm được việc này", 403);
    } else if (!manager) throw new TaskError("Chỉ trưởng phòng được thực hiện", 403);

    const me = session.user.id;
    const label = session.user.name ?? "";
    const now = new Date();

    await prisma.$transaction(async (tx) => {
      // Đổi trạng thái có điều kiện: hai người bấm cùng lúc thì chỉ 1 thao tác qua.
      const move = async (data: Prisma.TaskUpdateManyMutationInput, note?: string) => {
        const r = await tx.task.updateMany({ where: { id: task.id, status: { in: allowedFrom(action) } }, data });
        if (r.count !== 1) throw new TaskError("Việc đã đổi trạng thái, tải lại trang", 409);
        await tx.taskEvent.create({
          data: {
            taskId: task.id,
            actorId: me,
            actorLabel: label,
            action: action.toUpperCase(),
            fromStatus: task.status,
            toStatus: (data.status as typeof task.status | undefined) ?? task.status,
            note,
          },
        });
      };
      const pending = task.reports.find((r) => r.approved === null);

      if (body.action === "start") await move({ status: "IN_PROGRESS" });
      else if (body.action === "submit") {
        const files = await tx.taskFile.findMany({
          where: { id: { in: body.fileIds }, uploaderId: me, reportId: null },
          select: { id: true, mimeType: true, takenDate: true },
        });
        if (files.length !== body.fileIds.length) throw new TaskError("File đính kèm không hợp lệ, tải lại");
        const links = body.links.filter(Boolean);
        const amount = task.type === "DEBT" ? body.amount : null;
        const error = evidenceError(task.type, { result: body.result, fileCount: files.length, links, amount });
        if (error) throw new TaskError(error);
        await move({ status: "SUBMITTED", submittedAt: now });
        const report = await tx.taskReport.create({ data: { taskId: task.id, authorId: me, result: body.result.trim(), amount, links } });
        for (const f of files) {
          await tx.taskFile.update({
            where: { id: f.id },
            data: { reportId: report.id, dateFlag: f.mimeType.startsWith("image/") ? photoDateFlag(f.takenDate, vnDay(now)) : null },
          });
        }
      } else if (body.action === "approve" || body.action === "return") {
        if (!pending) throw new TaskError("Không có báo cáo đang chờ duyệt", 409);
        const approved = body.action === "approve";
        if (approved && needsPhotoDate(task.type) && hasUnknownPhoto(pending.files)) throw new TaskError(`${UNKNOWN_DATE_REASON}: không duyệt được, hãy Trả lại`, 409);
        if (body.action === "approve") await move({ status: "APPROVED", approvedAt: now }, body.note);
        else {
          await move(
            { status: "RETURNED", overdueSentOn: null, ...(body.dueAt ? { dueAt: body.dueAt, dueSoonSentAt: null } : {}) },
            body.dueAt ? `${body.note} (hạn mới ${fmtDue(body.dueAt)})` : body.note
          );
        }
        await tx.taskReport.update({
          where: { id: pending.id },
          data: { approved, reviewNote: body.note ?? null, reviewedById: me, reviewedAt: now },
        });
      } else if (body.action === "cancel") await move({ status: "CANCELLED" }, body.note);
      else {
        const moved = body.dueAt.getTime() !== task.dueAt.getTime();
        await move(
          { title: body.title, criteria: body.criteria, dueAt: body.dueAt, ...(moved ? { dueSoonSentAt: null, overdueSentOn: null } : {}) },
          moved ? `Hạn ${fmtDue(task.dueAt)} -> ${fmtDue(body.dueAt)}` : undefined
        );
      }
    });

    if (body.action === "return") {
      await notifyTask(
        task.assigneeId,
        "TASK_RETURNED",
        task.id,
        `Việc bị trả lại: ${task.title}`,
        `Lý do: ${body.note}. Hạn: ${fmtDue(body.dueAt ?? task.dueAt)}. Làm lại và Báo xong.`
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
