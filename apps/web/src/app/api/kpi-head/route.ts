import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError, ForbiddenError } from "@/lib/rbac";
import { getHeadKpi } from "@/lib/head-kpi";
import { getActiveSnapshot } from "@/lib/kpi-snapshot";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** KPI Trưởng phòng của 1 tháng: ?month=YYYY-MM. Chỉ tài khoản quản trị xem. Tháng đã chốt thì đọc bản chốt. */
export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
    const month = new URL(req.url).searchParams.get("month") ?? new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: "Tháng không hợp lệ (YYYY-MM)" }, { status: 400 });
    const [year, m] = month.split("-").map(Number);
    const snap = await getActiveSnapshot(year, m);
    if (snap?.data.head) return NextResponse.json({ kpi: snap.data.head, locked: true });
    return NextResponse.json({ kpi: await getHeadKpi(year, m), locked: false });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
    console.error("kpi-head GET error", err);
    return NextResponse.json({ error: "Không tính được KPI trưởng phòng" }, { status: 500 });
  }
}
