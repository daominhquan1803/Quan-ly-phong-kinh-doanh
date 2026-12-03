import { prisma, normalizeVN, isSampleMapping, isSampleOrder } from "@hoanggia/db";
import type { AmisSaleOrder } from "./amis";

/**
 * Đơn "Bản nháp", "Huỷ ghi", "Từ chối ghi" trên cột "Tình trạng ghi doanh số" của AMIS không được coi là đơn hàng thật.
 * Rỗng = hợp lệ.
 */
export function isExcludedRevenueStatus(revenueStatus: string | null): boolean {
  if (!revenueStatus) return false;
  const norm = normalizeVN(revenueStatus);
  return norm.includes("nhap") || norm.includes("huy") || norm.includes("tu choi");
}

export function toPurchaseLines(o: AmisSaleOrder) {
  if (!o.account_name || !o.sale_order_date || o.is_deleted || isExcludedRevenueStatus(o.revenue_status) || isSampleOrder(o)) return [];
  const orderDate = new Date(o.sale_order_date);
  if (Number.isNaN(orderDate.getTime())) return [];
  const accountName = o.account_name;
  return (o.sale_order_product_mappings ?? []).flatMap((m, lineNo) =>
    isSampleMapping(m)
      ? []
      : [
          {
            amisOrderId: o.id,
            lineNo,
            orderNo: o.sale_order_no,
            accountCode: o.account_code,
            accountName,
            orderDate,
            itemCode: m.product_code || null,
            itemName: m.description || m.product_code || "(Không rõ tên hàng)",
            unit: m.unit || null,
            quantity: m.amount ?? 0,
            value: m.total ?? (m.amount ?? 0) * (m.price ?? 0),
          },
        ],
  );
}

/** Thay toàn bộ dòng của từng đơn truyền vào (đơn huỷ/xoá thì chỉ xoá) — chạy lại không tạo dòng trùng. */
export async function savePurchaseLines(orders: AmisSaleOrder[]): Promise<number> {
  const byId = new Map(orders.map((o) => [o.id, o]));
  if (byId.size === 0) return 0;
  const data = [...byId.values()].flatMap(toPurchaseLines);
  await prisma.$transaction([
    prisma.purchaseLine.deleteMany({ where: { amisOrderId: { in: [...byId.keys()] } } }),
    prisma.purchaseLine.createMany({ data }),
  ]);
  return data.length;
}
