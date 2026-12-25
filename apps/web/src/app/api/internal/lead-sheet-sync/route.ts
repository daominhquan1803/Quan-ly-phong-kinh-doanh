import { NextRequest, NextResponse } from "next/server";
import { requireInternalToken, UnauthorizedError } from "@/lib/rbac";
import { syncLeadSheet } from "@/lib/lead-scan-data";
import { syncProspectTasks } from "@/lib/prospect-tasks";

export const dynamic = "force-dynamic";

/** Cho worker gọi theo lịch: kéo Google Sheet "Theo dõi khách tiềm năng" và nhập. Bảo vệ bằng INTERNAL_SYNC_TOKEN, không qua NextAuth. */
export async function POST(req: NextRequest) {
  try {
    requireInternalToken(req);
    const summary = await syncLeadSheet();
    // Việc gộp mốc trên Giao việc: mặc định tắt (PROSPECT_TASKS_ENABLED=1 mới chạy); lỗi ở đây không làm hỏng đồng bộ Sheet.
    const prospectTasks = await syncProspectTasks().catch((e) => {
      console.error("prospect tasks error", e);
      return { error: "Không tạo được việc gộp mốc" };
    });
    return NextResponse.json({ ...summary, prospectTasks });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    const message = err instanceof Error ? err.message : "Không đồng bộ được từ Google Sheet";
    console.error("internal lead-sheet-sync error", err);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
