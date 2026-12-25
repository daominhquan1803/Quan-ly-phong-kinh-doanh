import { NextResponse } from "next/server";
import { ForbiddenError, UnauthorizedError } from "./rbac";

/** Trả lỗi chung cho các route /api/prospects (route.ts của Next không được export hàm phụ). */
export function failProspect(err: unknown) {
  if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
  if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
  if (err instanceof Error && /gia hạn 1 lần/.test(err.message)) return NextResponse.json({ error: err.message }, { status: 400 });
  console.error("prospects error", err);
  return NextResponse.json({ error: "Không thực hiện được" }, { status: 500 });
}
