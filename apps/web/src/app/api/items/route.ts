import { NextResponse } from "next/server";
import { requireSession, UnauthorizedError } from "@/lib/rbac";
import { loadItems } from "@/lib/items";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireSession();
    return NextResponse.json({ items: await loadItems() });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    console.error("items GET error", err);
    return NextResponse.json({ error: "Không tải được danh sách hàng hóa" }, { status: 500 });
  }
}
