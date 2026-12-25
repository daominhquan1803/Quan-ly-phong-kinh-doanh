import { NextResponse } from "next/server";
import { isSystemAdmin, requireSession } from "@/lib/rbac";
import { failProspect } from "@/lib/prospect-route";
import { countPendingAdopt, listProspects } from "@/lib/prospect-track-data";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    return NextResponse.json({ rows: await listProspects(session), canManage: isSystemAdmin(session), pendingAdopt: isSystemAdmin(session) ? await countPendingAdopt() : 0 });
  } catch (e) {
    return failProspect(e);
  }
}
