import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@hoanggia/db";
import { canViewAllTasks, requireSession } from "@/lib/rbac";
import { TaskError, errorResponse } from "@/lib/tasks-server";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await requireSession();
    const file = await prisma.taskFile.findUnique({
      where: { id: params.id },
      include: { report: { select: { task: { select: { assigneeId: true } } } } },
    });
    const me = session.user.id;
    if (!file || !(canViewAllTasks(session) || file.uploaderId === me || file.report?.task.assigneeId === me))
      throw new TaskError("Không tìm thấy file", 404);
    const inline = file.mimeType.startsWith("image/") || file.mimeType === "application/pdf";
    return new NextResponse(new Uint8Array(file.data), {
      headers: {
        "Content-Type": file.mimeType,
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Chỉ gỡ được file của mình khi chưa gửi báo cáo; file đã gửi là bằng chứng, giữ nguyên. */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await requireSession();
    await prisma.taskFile.deleteMany({ where: { id: params.id, uploaderId: session.user.id, reportId: null } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
