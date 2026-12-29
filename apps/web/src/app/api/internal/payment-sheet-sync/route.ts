import { NextRequest, NextResponse } from "next/server";
import { requireInternalToken, UnauthorizedError } from "@/lib/rbac";
import { syncPaymentSheet } from "@/lib/payment-sheet";

export const dynamic = "force-dynamic";

/** Cho worker gọi theo lịch: đọc Google Sheet tiền về và ghi khoản mới. Bảo vệ bằng INTERNAL_SYNC_TOKEN. */
export async function POST(req: NextRequest) {
  try {
    requireInternalToken(req);
    return NextResponse.json(await syncPaymentSheet({}));
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    console.error("internal payment-sheet-sync error", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Không đồng bộ được từ Google Sheet" }, { status: 502 });
  }
}
