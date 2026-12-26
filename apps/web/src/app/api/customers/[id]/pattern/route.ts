import { NextRequest, NextResponse } from "next/server";
import { requireSession, isSystemAdmin, UnauthorizedError } from "@/lib/rbac";
import { changePattern, PatternError } from "@/lib/buying-pattern-service";
import { z } from "zod";

export const dynamic = "force-dynamic";

const schema = z.object({
  buyingPattern: z.enum(["REGULAR", "SEASONAL", "PROJECT"]),
  seasonMonths: z.array(z.number().int().min(1).max(12)).max(12).optional(),
  seasonLeadMonths: z.number().int().min(1).max(6).optional(),
  reason: z.string().max(500).optional(),
  reviewDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/** NVKD xin đổi kiểu mua khách của mình (chờ ADMIN duyệt); ADMIN đổi có hiệu lực ngay. */
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await requireSession();
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" }, { status: 400 });
    }
    const actor = { id: session.user.id, isAdmin: session.user.role === "ADMIN", isBoss: isSystemAdmin(session) };
    return NextResponse.json(await changePattern(actor, params.id, parsed.data));
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof PatternError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("customers/[id]/pattern PUT error", err);
    return NextResponse.json({ error: "Không lưu được kiểu mua của khách" }, { status: 500 });
  }
}
