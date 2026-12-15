import { NextResponse } from "next/server";
import { prisma, fetchQcItems, gradeOrder, conclude, buildQcMessage } from "@hoanggia/db";
import { UnauthorizedError, requireSession } from "@/lib/rbac";

export const dynamic = "force-dynamic";

/** Nút "Kiểm tra QC": chạy ngay cho 1 đơn nháp, trả kết quả tại chỗ. Chỉ đọc app QC, không gửi Zalo, không ghi gì. */
export async function POST(_req: Request, { params }: { params: { amisOrderId: string } }) {
  try {
    await requireSession();
  } catch (e) {
    if (e instanceof UnauthorizedError) return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
    throw e;
  }
  const row = await prisma.draftOrderQcCheck.findUnique({ where: { amisOrderId: Number(params.amisOrderId) || 0 } });
  if (!row) return NextResponse.json({ error: "Không thấy đơn nháp này" }, { status: 404 });

  const items = await fetchQcItems(row.codes);
  if (!items) return NextResponse.json({ error: "Không gọi được app QC" }, { status: 502 });
  const results = gradeOrder(row.codes, items);
  return NextResponse.json({
    conclusion: conclude(results),
    results,
    text: buildQcMessage({ orderNo: row.orderNo, customer: row.customerName }, results),
  });
}
