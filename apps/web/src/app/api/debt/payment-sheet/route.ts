import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@hoanggia/db";
import { requireAdmin, UnauthorizedError, ForbiddenError } from "@/lib/rbac";
import { syncPaymentSheet, paymentSheetConfig, PAYMENT_SHEET_BATCH_NAME } from "@/lib/payment-sheet";

export const dynamic = "force-dynamic";

function fail(err: unknown) {
  if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
  if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
  console.error("debt/payment-sheet error", err);
  return NextResponse.json({ error: err instanceof Error ? err.message : "Không đọc được Google Sheet" }, { status: 400 });
}

/** Trạng thái: đã cấu hình chưa, lần gần nhất sheet đem về khoản mới. */
export async function GET() {
  try {
    await requireAdmin();
    const last = await prisma.debtImportBatch.findFirst({
      where: { fileName: PAYMENT_SHEET_BATCH_NAME },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, createdCount: true },
    });
    return NextResponse.json({ configured: paymentSheetConfig() !== null, last });
  } catch (err) {
    return fail(err);
  }
}

/** `{ dryRun: true }` chỉ xem trước, không ghi. `removeIds`: các khoản người dùng xác nhận gỡ (đã thấy ở bản xem trước). */
export async function POST(req: NextRequest) {
  try {
    const session = await requireAdmin();
    const body = (await req.json().catch(() => ({}))) as { dryRun?: unknown; removeIds?: unknown };
    const removeIds = Array.isArray(body.removeIds) ? body.removeIds.filter((id): id is string => typeof id === "string") : [];
    return NextResponse.json(await syncPaymentSheet({ dryRun: body.dryRun !== false, userId: session.user.id, removeIds }));
  } catch (err) {
    return fail(err);
  }
}
