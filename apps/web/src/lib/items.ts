import { prisma, Prisma } from "@hoanggia/db";
import { normalizeVN } from "@/lib/text-normalize";

interface ItemGroupRow {
  itemKey: string;
  itemCode: string | null;
  itemName: string;
  customers: string[];
  totalQuantity: string;
  totalValue: string;
  lineCount: number;
  lastOrderDate: Date | null;
  inventoryQty: string | null;
}

/**
 * Danh sách mã hàng gộp từ OrderItem (đồng bộ sẵn từ AMIS qua Order) — mỗi mã hàng 1 dòng, kèm
 * các khách từng mua + tổng SL/giá trị luỹ kế + tồn kho hiện tại (bảng ProductInventory, đồng
 * bộ từ AMIS "Stocks/product_ledger" — xem apps/worker/src/sync/amis.ts). Nhóm theo itemCode;
 * đơn không có itemCode thì nhóm theo itemName (ponytail: lấy MAX(itemName) đại diện cho tên
 * hiển thị, không xử lý lệch chính tả giữa các lần nhập — nếu sai lệch nhiều, thêm bước chuẩn
 * hoá tên sau). Tồn kho null nếu mã hàng chưa từng thấy trong lần đồng bộ tồn kho gần nhất.
 *
 * Có `customer`: chỉ tính các đơn của khách có tên khớp (SL/giá trị là của riêng khách đó,
 * tồn kho vẫn là toàn công ty).
 */
export async function loadItems(customer?: string) {
  let where = Prisma.empty;
  const q = normalizeVN(customer ?? "");
  if (q) {
    const all = await prisma.$queryRaw<{ customerName: string }[]>(Prisma.sql`SELECT DISTINCT "customerName" FROM orders`);
    const names = all.map((r) => r.customerName).filter((n) => n && normalizeVN(n).includes(q));
    if (names.length === 0) return [];
    where = Prisma.sql`WHERE o."customerName" IN (${Prisma.join(names)})`;
  }

  const rows = await prisma.$queryRaw<ItemGroupRow[]>(Prisma.sql`
    SELECT
      COALESCE(NULLIF(oi."itemCode", ''), oi."itemName") AS "itemKey",
      MAX(oi."itemCode") AS "itemCode",
      MAX(oi."itemName") AS "itemName",
      array_agg(DISTINCT o."customerName") AS customers,
      SUM(oi.quantity) AS "totalQuantity",
      SUM(oi."totalPrice") AS "totalValue",
      COUNT(*)::int AS "lineCount",
      MAX(o."orderDate") AS "lastOrderDate",
      MAX(pi.quantity) AS "inventoryQty"
    FROM order_items oi
    JOIN orders o ON o.id = oi."orderId"
    LEFT JOIN product_inventory pi ON pi."itemCode" = oi."itemCode"
    ${where}
    GROUP BY "itemKey"
    ORDER BY "lastOrderDate" DESC NULLS LAST
  `);

  return rows.map((r) => ({
    itemKey: r.itemKey,
    itemCode: r.itemCode,
    itemName: r.itemName,
    // Cùng 1 khách hay bị nhập lệch hoa/thường, khoảng trắng — chỉ giữ 1 tên.
    customers: Array.from(new Map(r.customers.filter(Boolean).map((c) => [normalizeVN(c), c.trim()])).values()).sort(),
    totalQuantity: Number(r.totalQuantity),
    totalValue: Number(r.totalValue),
    lineCount: r.lineCount,
    lastOrderDate: r.lastOrderDate,
    inventoryQty: r.inventoryQty == null ? null : Number(r.inventoryQty),
  }));
}
