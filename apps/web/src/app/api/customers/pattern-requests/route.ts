import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, requireSystemAdmin, UnauthorizedError, ForbiddenError } from "@/lib/rbac";
import { decidePatternRequest, getPatternReport, PatternError } from "@/lib/buying-pattern-service";
import { z } from "zod";

export const dynamic = "force-dynamic";

const schema = z.object({
  requestId: z.string().min(1),
  approve: z.boolean(),
  reviewDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  note: z.string().max(500).optional(),
});

function fail(err: unknown) {
  if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
  if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
  if (err instanceof PatternError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error("customers/pattern-requests error", err);
  return NextResponse.json({ error: "Không xử lý được yêu cầu đổi kiểu mua" }, { status: 500 });
}

/** JSON: chờ duyệt, đang miễn chạm, bị chốt chặn, hết hạn — cho màn ADMIN và báo cáo thứ 6. */
export async function GET() {
  try {
    await requireAdmin();
    return NextResponse.json(await getPatternReport());
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSystemAdmin();
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "Dữ liệu không hợp lệ" }, { status: 400 });
    const { requestId, ...input } = parsed.data;
    await decidePatternRequest({ id: session.user.id, isAdmin: true, isBoss: true }, requestId, input);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return fail(err);
  }
}
