import { NextRequest, NextResponse } from "next/server";
import { requireSystemAdmin } from "@/lib/rbac";
import { adoptExisting } from "@/lib/prospect-track-data";
import { failProspect } from "@/lib/prospect-route";

export const dynamic = "force-dynamic";

/** Chốt ngày chuyển: nhận khách đang có trên Sheet về app. Chỉ quản trị hệ thống. */
export async function POST(req: NextRequest) {
  try {
    const session = await requireSystemAdmin();
    const body = (await req.json().catch(() => ({}))) as { receivedAt?: string };
    const day = /^\d{4}-\d{2}-\d{2}$/.test(body.receivedAt ?? "") ? body.receivedAt! : "2026-12-25";
    return NextResponse.json({ ok: true, ...(await adoptExisting(session.user.id, day)) });
  } catch (e) {
    return failProspect(e);
  }
}
