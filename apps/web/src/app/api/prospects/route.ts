import { NextResponse } from "next/server";
import { isSystemAdmin, requireSession, ForbiddenError, UnauthorizedError } from "@/lib/rbac";
import { listProspects } from "@/lib/prospect-track-data";

export const dynamic = "force-dynamic";

export function failProspect(err: unknown) {
  if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
  if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
  if (err instanceof Error && /gia hạn 1 lần/.test(err.message)) return NextResponse.json({ error: err.message }, { status: 400 });
  console.error("prospects error", err);
  return NextResponse.json({ error: "Không thực hiện được" }, { status: 500 });
}

export async function GET() {
  try {
    const session = await requireSession();
    return NextResponse.json({ rows: await listProspects(session), canManage: isSystemAdmin(session) });
  } catch (e) {
    return failProspect(e);
  }
}
