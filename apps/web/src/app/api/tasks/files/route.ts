import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@hoanggia/db";
import { requireSession } from "@/lib/rbac";
import { sniffImageMime } from "@/lib/business-trip-report";
import { MAX_TASK_FILES, MAX_TASK_FILE_BYTES } from "@/lib/tasks";
import { TaskError, errorResponse } from "@/lib/tasks-server";

export const dynamic = "force-dynamic";

const OFFICE: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  doc: "application/msword",
};

/** Loại file xác định theo nội dung (không tin Content-Type trình duyệt gửi). */
function sniff(buf: Buffer, name: string): string | null {
  const image = sniffImageMime(buf);
  if (image) return image;
  if (buf.subarray(0, 4).toString("latin1") === "%PDF") return "application/pdf";
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const zip = buf[0] === 0x50 && buf[1] === 0x4b;
  const ole = buf.readUInt32BE(0) === 0xd0cf11e0;
  if ((zip && (ext === "xlsx" || ext === "docx")) || (ole && (ext === "xls" || ext === "doc"))) return OFFICE[ext];
  return null;
}

/** Tải 1 file bằng chứng (multipart: file, takenDate tuỳ chọn). Gắn vào báo cáo khi Báo xong. */
export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const pending = await prisma.taskFile.count({ where: { uploaderId: session.user.id, reportId: null } });
    if (pending >= MAX_TASK_FILES * 4) throw new TaskError("Quá nhiều file chưa gửi, hãy Báo xong hoặc gỡ bớt");
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size < 8) throw new TaskError("Thiếu file");
    if (file.size > MAX_TASK_FILE_BYTES) throw new TaskError("File quá lớn (tối đa 5 MB)", 413);
    const buf = Buffer.from(await file.arrayBuffer());
    const mimeType = sniff(buf, file.name);
    if (!mimeType) throw new TaskError("Chỉ nhận ảnh, PDF, Excel, Word");
    const takenDate = String(form.get("takenDate") ?? "");
    const saved = await prisma.taskFile.create({
      data: {
        uploaderId: session.user.id,
        fileName: file.name.slice(0, 200),
        mimeType,
        sizeBytes: buf.length,
        data: buf,
        takenDate: /^\d{4}-\d{2}-\d{2}$/.test(takenDate) ? takenDate : null,
      },
      select: { id: true, fileName: true, mimeType: true, takenDate: true },
    });
    return NextResponse.json({ file: saved }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
