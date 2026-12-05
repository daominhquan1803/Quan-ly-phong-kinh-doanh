import { normalizeVN } from "@/lib/text-normalize";

/** Lọc theo mã hoặc tên hàng — dùng chung cho màn hình (client) và file Excel (server). */
export function itemMatches(item: { itemCode: string | null; itemName: string }, search: string): boolean {
  const q = normalizeVN(search);
  return !q || normalizeVN(item.itemCode ?? "").includes(q) || normalizeVN(item.itemName).includes(q);
}
