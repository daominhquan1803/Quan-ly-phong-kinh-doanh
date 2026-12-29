import { NextRequest, NextResponse } from "next/server";
import { parseDebtPaymentsExcel } from "@/lib/debt-payments-parser";
import { importPayments } from "@/lib/debt-payments-import";
import { requireAdmin, UnauthorizedError, ForbiddenError } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const session = await requireAdmin();

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Thiếu file" }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const { rows, errors } = parseDebtPaymentsExcel(buffer);

    const { newRows: _newRows, ...result } = await importPayments({ rows, errors, fileName: file.name, userId: session.user.id });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
    console.error("debt/import/payments/commit error", err);
    const message = err instanceof Error ? err.message : "Ghi nhận Tiền về thất bại.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
