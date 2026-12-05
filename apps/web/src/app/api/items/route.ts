import { NextRequest, NextResponse } from "next/server";
import { requireSession, UnauthorizedError } from "@/lib/rbac";
import { loadItems } from "@/lib/items";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireSession();
    const customer = new URL(req.url).searchParams.get("customer")?.trim().slice(0, 200);
    return NextResponse.json({ items: await loadItems(customer) });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    console.error("items GET error", err);
    return NextResponse.json({ error: "Không tải được danh sách hàng hóa" }, { status: 500 });
  }
}
