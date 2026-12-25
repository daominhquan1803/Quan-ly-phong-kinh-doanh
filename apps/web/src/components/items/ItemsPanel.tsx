"use client";

import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { Search, X, Package, RefreshCw, Download, BarChart3, ChevronLeft, ChevronRight } from "lucide-react";
import { cn, formatCurrencyVND, formatUnitPrice, formatDateVN } from "@/lib/utils";
import { normalizeVN } from "@/lib/text-normalize";
import { itemMatches } from "@/lib/item-match";
import { EmptyState } from "@/components/ux/states";

const PAGE_SIZE = 20;

interface ItemRow {
  itemKey: string;
  itemCode: string | null;
  itemName: string;
  customers: string[];
  totalQuantity: number;
  totalValue: number;
  lineCount: number;
  lastOrderDate: string | null;
  inventoryQty: number | null;
}

interface ItemLine {
  currency: string;
  id: string;
  orderCode: string;
  customerName: string;
  customerCode: string | null;
  orderDate: string | null;
  status: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

function itemsQuery(customer: string) {
  return {
    queryKey: ["items", customer],
    queryFn: async () => {
      const res = await fetch(`/api/items?${new URLSearchParams({ customer })}`);
      if (!res.ok) throw new Error("Không tải được danh sách hàng hóa");
      return (await res.json()) as { items: ItemRow[] };
    },
  };
}

function ItemDetailModal({ item, customer, onClose }: { item: ItemRow; customer: string; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ["item-lines", item.itemKey],
    queryFn: async () => {
      const res = await fetch(`/api/items/${encodeURIComponent(item.itemKey)}`);
      if (!res.ok) throw new Error("Không tải được chi tiết");
      return (await res.json()) as { lines: ItemLine[] };
    },
  });

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-2xl border border-white/10 bg-card p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">{item.itemName}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {item.itemCode ?? "(không mã)"} · {item.lineCount} dòng đơn · {item.customers.length} khách hàng
            </p>
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-muted-foreground hover:bg-white/10 hover:text-ink" aria-label="Đóng">
            <X className="h-4 w-4" />
          </button>
        </div>

        {isLoading ? (
          <p className="p-3 text-xs text-muted-foreground">Đang tải...</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/10">
            <table className="w-full text-xs">
              <thead className="bg-white/[0.03] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Đơn hàng</th>
                  <th className="px-3 py-2 text-left font-medium">Khách hàng</th>
                  <th className="px-3 py-2 text-left font-medium">Ngày đặt</th>
                  <th className="px-3 py-2 text-right font-medium">SL</th>
                  <th className="px-3 py-2 text-right font-medium">Đơn giá</th>
                  <th className="px-3 py-2 text-right font-medium">Thành tiền</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {(data?.lines ?? []).filter((l) => normalizeVN(l.customerName).includes(normalizeVN(customer))).map((l) => (
                  <tr key={l.id}>
                    <td className="px-3 py-2 font-mono text-ink">{l.orderCode}</td>
                    <td className="px-3 py-2 text-ink">{l.customerName}</td>
                    <td className="px-3 py-2 text-muted-foreground">{formatDateVN(l.orderDate)}</td>
                    <td className="px-3 py-2 text-right text-ink">{l.quantity}</td>
                    <td className="px-3 py-2 text-right text-muted-foreground">{formatUnitPrice(l.unitPrice, l.currency)}</td>
                    <td className="px-3 py-2 text-right font-mono text-ink">{formatCurrencyVND(l.totalPrice)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

/** Danh sách mã hàng gộp từ đơn hàng (đồng bộ sẵn từ AMIS) — lọc theo mã/tên hàng và khách hàng. */
export function ItemsPanel({ isAdmin }: { isAdmin: boolean }) {
  const [search, setSearch] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [selected, setSelected] = useState<ItemRow | null>(null);
  const [page, setPage] = useState(1);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const queryClient = useQueryClient();

  // Cùng luồng đồng bộ AMIS của trang Đơn hàng — chạy cả đơn hàng lẫn tồn kho.
  async function handleSync() {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const res = await fetch("/api/orders/sync", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Đồng bộ thất bại");
      await queryClient.invalidateQueries({ queryKey: ["items"] });
      setSyncMessage({ ok: true, text: json.message ?? "Đã đồng bộ AMIS." });
    } catch (e) {
      setSyncMessage({ ok: false, text: e instanceof Error ? e.message : "Có lỗi xảy ra" });
    } finally {
      setSyncing(false);
    }
  }

  // Lọc khách do server tính (SL/giá trị riêng của khách đó, giống file Excel) — chờ ngừng gõ mới gọi.
  const [customer, setCustomer] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setCustomer(customerFilter.trim()), 300);
    return () => clearTimeout(t);
  }, [customerFilter]);

  const all = useQuery(itemsQuery("")); // danh sách gợi ý tên khách
  const { data, isLoading, isPlaceholderData } = useQuery({ ...itemsQuery(customer), placeholderData: keepPreviousData });
  const stale = isPlaceholderData || customer !== customerFilter.trim();

  const filtered = useMemo(() => (data?.items ?? []).filter((it) => itemMatches(it, search)), [data, search]);

  const customerNames = useMemo(
    () => Array.from(new Set((all.data?.items ?? []).flatMap((it) => it.customers))).sort((a, b) => a.localeCompare(b, "vi")),
    [all.data]
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paged = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const exportHref = `/api/items/export?${new URLSearchParams({ q: search, customer: customerFilter })}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Tìm theo mã hàng hoặc tên hàng..."
            className="input pl-9"
          />
        </div>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={customerFilter}
            onChange={(e) => {
              setCustomerFilter(e.target.value);
              setPage(1);
            }}
            list="item-customers"
            placeholder="Chọn hoặc gõ tên khách hàng..."
            className="input pl-9"
          />
          <datalist id="item-customers">
            {customerNames.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
        {isAdmin && (
          <button
            onClick={handleSync}
            disabled={syncing}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-amber-foreground hover:bg-amber-400 disabled:opacity-50"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} />
            {syncing ? "Đang đồng bộ..." : "Đồng bộ AMIS"}
          </button>
        )}
        <a
          href={exportHref}
          title="Xuất theo bộ lọc đang chọn (mã/tên hàng, khách hàng)"
          className="flex items-center justify-center gap-1.5 rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-ink hover:bg-white/[0.06]"
        >
          <Download className="h-3.5 w-3.5" />
          {customerFilter.trim() ? "Tải Excel theo khách" : "Tải Excel tồn kho"}
        </a>
      </div>

      {syncMessage && (
        <p role="status" className={cn("text-xs", syncMessage.ok ? "text-muted-foreground" : "text-alert")}>
          {syncMessage.text}
        </p>
      )}

      {isLoading ? (
        <p className="text-xs text-muted-foreground">Đang tải...</p>
      ) : filtered.length === 0 ? (
        <EmptyState title="Không có mã hàng nào khớp" />
      ) : (
        <div className={cn("overflow-x-auto rounded-xl border border-white/10", stale && "opacity-50")}>
          <table className="w-full text-xs">
            <thead className="bg-white/[0.03] text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Mã hàng</th>
                <th className="px-3 py-2 text-left font-medium">Tên hàng</th>
                <th className="px-3 py-2 text-left font-medium">Khách hàng</th>
                <th className="px-3 py-2 text-right font-medium">Tổng SL</th>
                <th className="px-3 py-2 text-right font-medium">Tổng giá trị</th>
                <th className="px-3 py-2 text-right font-medium">Tồn kho</th>
                <th className="px-3 py-2 text-left font-medium">Đơn gần nhất</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {paged.map((it) => (
                <tr
                  key={it.itemKey}
                  onClick={() => setSelected(it)}
                  className="cursor-pointer hover:bg-white/[0.04]"
                >
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-ink">
                    {it.itemCode ?? "—"}
                    <a
                      href={`/reports?tab=sales&by=item&q=${encodeURIComponent(it.itemCode ?? it.itemName)}`}
                      onClick={(e) => e.stopPropagation()}
                      className="ml-2 inline-block align-middle text-info-500 hover:opacity-70"
                      title="Xem doanh số đơn hàng và đi hàng theo tháng của mã hàng này"
                      aria-label="Xem doanh số"
                    >
                      <BarChart3 className="h-3.5 w-3.5" />
                    </a>
                  </td>
                  <td className="px-3 py-2 text-ink">
                    <span className="flex items-center gap-1.5">
                      <Package className="h-3 w-3 shrink-0 text-muted-foreground" />
                      <span className="block max-w-[22rem] truncate" title={it.itemName}>
                        {it.itemName}
                      </span>
                    </span>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    <span className="flex items-center gap-1" title={it.customers.join("\n")}>
                      <span className="block max-w-[16rem] truncate">{it.customers[0]}</span>
                      {it.customers.length > 1 && <span className="shrink-0">+{it.customers.length - 1}</span>}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right text-ink">{it.totalQuantity}</td>
                  <td className="px-3 py-2 text-right font-mono text-ink">{formatCurrencyVND(it.totalValue)}</td>
                  <td className="px-3 py-2 text-right text-ink">{it.inventoryQty ?? "—"}</td>
                  <td className="px-3 py-2 text-muted-foreground">{formatDateVN(it.lastOrderDate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {filtered.length > 0 && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {(currentPage - 1) * PAGE_SIZE + 1}–{(currentPage - 1) * PAGE_SIZE + paged.length} / {filtered.length} mã hàng
          </span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setPage(currentPage - 1)}
              disabled={currentPage <= 1}
              className="flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1 hover:text-ink disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Trước
            </button>
            <span className="font-mono">
              {currentPage} / {totalPages}
            </span>
            <button
              onClick={() => setPage(currentPage + 1)}
              disabled={currentPage >= totalPages}
              className="flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1 hover:text-ink disabled:opacity-40"
            >
              Sau <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {selected && <ItemDetailModal item={selected} customer={customer} onClose={() => setSelected(null)} />}
    </div>
  );
}
