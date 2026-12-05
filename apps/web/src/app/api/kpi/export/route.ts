import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/rbac";
import { getKpiForMonth } from "@/lib/kpi-snapshot";
import { buildKpiWorkbook, kpiFileName, type Scope } from "@/lib/kpi-export";
import { kpiError, monthSchema } from "@/lib/kpi-api";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const p = monthSchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!p.success) return NextResponse.json({ error: "Tháng không hợp lệ" }, { status: 400 });
    const { year, month } = p.data;
    const { id, role } = session.user;
    const scope: Scope =
      role !== "ADMIN" ? { kind: "sales", employeeId: id }
      : session.user.accessLevel === "OPERATOR" ? { kind: "admin", adminId: id }
      : { kind: "all" };
    const { data, lock } = await getKpiForMonth(year, month);
    const missing =
      (scope.kind === "sales" && !data.sales.some((s) => s.employeeId === id)) ||
      (scope.kind === "admin" && !data.admins.some((a) => a.adminId === id));
    if (missing) return NextResponse.json({ error: "Không có phiếu KPI của bạn trong tháng này" }, { status: 404 });
    const buffer = await buildKpiWorkbook({ year, month, data, scope, lock });
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${kpiFileName(year, month, !!lock)}"`,
      },
    });
  } catch (err) {
    return kpiError(err, "kpi export GET error", "Không xuất được file KPI");
  }
}
