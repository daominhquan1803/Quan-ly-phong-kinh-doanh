import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@hoanggia/db";
import { isSystemAdmin, requireSession, requireSystemAdmin } from "@/lib/rbac";
import { errorResponse, periodRange, statsByPerson } from "@/lib/tasks-server";

export const dynamic = "force-dynamic";

/** badge=1: số đỏ trên menu (ai cũng gọi được). Còn lại: bảng tổng hợp theo người (trưởng phòng). */
export async function GET(req: NextRequest) {
  try {
    const q = req.nextUrl.searchParams;
    if (q.get("badge")) {
      const session = await requireSession();
      const me = session.user.id;
      const count = await prisma.task.count({
        where: isSystemAdmin(session)
          ? { status: "SUBMITTED" }
          : { assigneeId: me, OR: [{ status: "RETURNED" }, { status: { in: ["NEW", "IN_PROGRESS"] }, dueAt: { lt: new Date() } }] },
      });
      return NextResponse.json({ count });
    }
    await requireSystemAdmin();
    const range = periodRange(q.get("period") ?? "week", q.get("date") ?? "");
    return NextResponse.json({ ...range, people: await statsByPerson(range, q.get("type") ?? undefined) });
  } catch (err) {
    return errorResponse(err);
  }
}
