"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { toast } from "@/components/ux/toast";
import { confirmDialog } from "@/components/ux/confirm";
import { cn, formatCurrencyVND, formatDateVN } from "@/lib/utils";
import { EmptyState } from "@/components/ux/states";

// Nhãn khớp CANCEL_REASONS/CANCEL_SOURCES/STOCK_STATUSES ở packages/db/src/po-line-state.ts
// (không import được vì file đó kéo theo Prisma vào trình duyệt).
const REASONS: Record<string, string> = { KHACH_KHONG_LAY: "Khách không lấy", LEN_PHIEN_BAN: "Lên phiên bản", GIAO_TRE: "Mình giao trễ nên khách huỷ", KHAC: "Khác" };
const SOURCES: Record<string, string> = { PKD: "PKD huỷ", KHO: "Kho báo huỷ" };
const STOCK_STATUSES: Record<string, string> = { KHONG_CO: "Không có hàng dư", TRONG_KHO: "Còn trong kho", DA_TIEU_HUY: "Đã tiêu huỷ", DA_BAN_LAI: "Đã bán lại" };
const STALE_DAYS = 60;

interface Line {
  id: string;
  poCode: string;
  poDate: string | null;
  customerCode: string | null;
  itemCode: string | null;
  itemName: string | null;
  statusRaw: string | null;
  poQuantity: string | null;
  totalDeliveredQty: string | null;
  remainingQty: string | null;
  remainingValue: string;
  isStock: boolean;
  stockByName: string | null;
  stockNote: string | null;
  stockNextDate: string | null;
  stockNextQty: string | null;
  cancelledQty: string;
  salesEmployee: { name: string } | null;
  deliveryEvents: { eventDate: string }[];
}

interface Cancellation {
  id: string;
  qty: string;
  value: string;
  reason: string;
  source: string;
  note: string | null;
  stockStatus: string | null;
  createdByName: string;
  createdAt: string;
  revokedAt: string | null;
  revokedByName: string | null;
  line: { poCode: string; customerCode: string | null; itemCode: string | null; itemName: string | null; salesEmployee: { name: string } | null };
}

const input = "rounded-lg border border-gray-200/90 bg-navy-50/70 px-2 py-1.5 text-sm text-ink";
const button = "rounded-lg border border-gray-200/90 bg-navy-50/70 px-3 py-1.5 text-xs font-semibold text-ink2 hover:text-ink hover:border-brandRed-600 disabled:opacity-50";
const th = "px-3 py-2 text-left text-xs font-semibold text-ink2 whitespace-nowrap";
const td = "px-3 py-2 text-sm text-ink align-top";
const num = (v: string | number | null | undefined) => (v == null ? "—" : Number(v).toLocaleString("vi-VN"));

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Không tải được dữ liệu");
  return json as T;
}

/** Gửi thao tác, báo kết quả và tải lại mọi số liệu liên quan. */
function useLineAction() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function run(body: Record<string, unknown>, done: string): Promise<boolean> {
    setBusy(true);
    try {
      const res = await fetch("/api/shipping-status/line-state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(json.error ?? "Không cập nhật được", "error");
        return false;
      }
      toast(json.errors?.length ? `${done}. Bỏ qua: ${json.errors.join("; ")}` : done, json.errors?.length ? "error" : "success");
      await queryClient.invalidateQueries({ predicate: (q) => /shipping-status|po-line-state|production/.test(String(q.queryKey[0])) });
      return true;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy };
}

/** Hộp chọn dòng hàng của 1 PO để đánh dấu đơn tồn hoặc huỷ phần chưa giao. */
export function LineStateDialog({ poCode, onClose }: { poCode: string; onClose: () => void }) {
  const { data, error } = useQuery({
    queryKey: ["po-line-state", "po", poCode],
    queryFn: () => getJson<{ lines: Line[] }>(`/api/shipping-status/line-state?poCode=${encodeURIComponent(poCode)}`),
  });
  const { run, busy } = useLineAction();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [qty, setQty] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [nextDate, setNextDate] = useState("");
  const [reason, setReason] = useState("KHACH_KHONG_LAY");
  const [source, setSource] = useState("PKD");

  const lines = data?.lines ?? [];
  const items = () => [...picked].map((lineId) => ({ lineId, qty: qty[lineId] ? Number(qty[lineId]) : undefined }));
  const toggle = (id: string) => setPicked((p) => (p.has(id) ? new Set([...p].filter((x) => x !== id)) : new Set(p).add(id)));

  async function send(action: "stock" | "unstock" | "cancel") {
    if (action === "cancel" && !(await confirmDialog(`Huỷ phần chưa giao của ${picked.size} dòng trong PO ${poCode}? Khôi phục được ở tab "Đã huỷ".`))) return;
    const done = action === "stock" ? "Đã đánh dấu đơn tồn" : action === "unstock" ? "Đã bỏ đơn tồn" : "Đã huỷ phần chưa giao";
    if (await run({ action, items: items(), note, nextDate: nextDate || null, reason, source }, done)) {
      setPicked(new Set());
      setQty({});
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={`Đơn tồn và huỷ hàng ${poCode}`}>
      <div className="w-full max-w-4xl rounded-2xl border border-gray-200/80 bg-navy-900 p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="font-semibold text-ink">Đơn tồn và huỷ hàng: {poCode}</h3>
          <button onClick={onClose} aria-label="Đóng" className={button}>
            <X className="h-4 w-4" />
          </button>
        </div>
        {error && <p className="text-sm text-alert">{(error as Error).message}</p>}
        {data && !lines.length && <p className="text-sm text-ink2">Không tìm thấy PO này (hoặc không phải đơn của anh/chị).</p>}
        {lines.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full">
                <thead>
                  <tr>
                    {["Chọn", "Mã / tên hàng", "SL PO", "Đã giao", "Còn nợ", "Đã huỷ", "Tình trạng", "SL thao tác"].map((h) => (
                      <th key={h} className={th}>
                        {h === "Chọn" ? (
                          <label className="flex items-center gap-1">
                            <input type="checkbox" checked={picked.size === lines.length} onChange={(e) => setPicked(new Set(e.target.checked ? lines.map((l) => l.id) : []))} />
                            Cả PO
                          </label>
                        ) : (
                          h
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id} className="border-t border-gray-200/60">
                      <td className={td}>
                        <input type="checkbox" aria-label={`Chọn ${l.itemCode ?? l.itemName}`} checked={picked.has(l.id)} onChange={() => toggle(l.id)} />
                      </td>
                      <td className={td}>
                        <span className="font-mono text-xs">{l.itemCode ?? "—"}</span>
                        <span className="block text-xs text-ink2">{l.itemName}</span>
                      </td>
                      <td className={td}>{num(l.poQuantity)}</td>
                      <td className={td}>{num(l.totalDeliveredQty)}</td>
                      <td className={td}>{num(l.remainingQty)}</td>
                      <td className={td}>{Number(l.cancelledQty) ? num(l.cancelledQty) : "—"}</td>
                      <td className={cn(td, "text-xs")}>
                        {l.statusRaw === "Kết thúc" ? "Đã đóng" : l.isStock ? "Đơn tồn" : "Đang giao"}
                        {l.stockNextDate && <span className="block text-ink2">Hẹn {formatDateVN(l.stockNextDate)}: {num(l.stockNextQty)}</span>}
                      </td>
                      <td className={td}>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          aria-label={`Số lượng thao tác ${l.itemCode ?? ""}`}
                          placeholder="Tất cả"
                          value={qty[l.id] ?? ""}
                          onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value }))}
                          className={cn(input, "w-24")}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-ink2">SL thao tác là số huỷ, hoặc số khách hẹn lấy đợt tới. Bỏ trống là toàn bộ phần còn nợ.</p>
            <label className="mt-3 block text-xs text-ink2">
              Ghi chú (bắt buộc khi đánh dấu tồn hoặc huỷ lý do Khác)
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={cn(input, "mt-1 w-full")} />
            </label>
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="text-xs text-ink2">
                Ngày khách hẹn lấy (nếu có)
                <input type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} className={cn(input, "mt-1 block")} />
              </label>
              <button disabled={busy || !picked.size} onClick={() => send("stock")} className={button}>Đánh dấu đơn tồn</button>
              <button disabled={busy || !picked.size} onClick={() => send("unstock")} className={button}>Bỏ đơn tồn</button>
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-gray-200/60 pt-3">
              <label className="text-xs text-ink2">
                Lý do huỷ
                <select value={reason} onChange={(e) => setReason(e.target.value)} className={cn(input, "mt-1 block")}>
                  {Object.entries(REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="text-xs text-ink2">
                Nguồn
                <select value={source} onChange={(e) => setSource(e.target.value)} className={cn(input, "mt-1 block")}>
                  {Object.entries(SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <button disabled={busy || !picked.size} onClick={() => send("cancel")} className={cn(button, "text-alert")}>Huỷ phần chưa giao</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PoSearch({ onOpen }: { onOpen: (poCode: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onOpen(value.trim());
      }}
    >
      <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Nhập đúng Số PO" aria-label="Số PO" className={input} />
      <button type="submit" className={button}>Mở PO để đánh dấu tồn / huỷ</button>
    </form>
  );
}

export function StockOrders() {
  const [poCode, setPoCode] = useState<string | null>(null);
  const { data, error, isLoading } = useQuery({
    queryKey: ["po-line-state", "stock"],
    queryFn: () => getJson<{ lines: Line[] }>("/api/shipping-status/line-state?view=stock"),
  });
  const lines = data?.lines ?? [];
  const total = lines.reduce((s, l) => s + Number(l.remainingValue), 0);
  const idleDays = (l: Line) => {
    const from = l.deliveryEvents[0]?.eventDate ?? l.poDate;
    return from ? Math.floor((Date.now() - new Date(from).getTime()) / 86_400_000) : null;
  };

  return (
    <div className="space-y-3">
      <PoSearch onOpen={setPoCode} />
      <p className="text-xs text-ink2">
        Đơn tồn không tính trễ, trừ đợt khách đã hẹn ngày. Dòng quá {STALE_DAYS} ngày không giao được tô cảnh báo. Còn nợ: {lines.length} dòng, {formatCurrencyVND(total)}.
      </p>
      {error && <p className="text-sm text-alert">{(error as Error).message}</p>}
      {isLoading && <p className="text-sm text-ink2">Đang tải...</p>}
      {data && !lines.length && <EmptyState title="Chưa có đơn tồn" />}
      {lines.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-gray-200/80">
          <table className="min-w-full">
            <thead>
              <tr>
                {["Số PO", "Khách", "NVKD", "Mã / tên hàng", "Còn nợ", "Giá trị còn", "Đợt hẹn", "Không giao", "Ghi chú", ""].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const idle = idleDays(l);
                return (
                  <tr key={l.id} className={cn("border-t border-gray-200/60", idle != null && idle > STALE_DAYS && "bg-amber-500/10")}>
                    <td className={cn(td, "font-mono text-xs whitespace-nowrap")}>{l.poCode}</td>
                    <td className={td}>{l.customerCode ?? "—"}</td>
                    <td className={td}>{l.salesEmployee?.name ?? "—"}</td>
                    <td className={td}>
                      <span className="font-mono text-xs">{l.itemCode ?? "—"}</span>
                      <span className="block text-xs text-ink2">{l.itemName}</span>
                    </td>
                    <td className={td}>{num(l.remainingQty)}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{formatCurrencyVND(l.remainingValue)}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{l.stockNextDate ? `${formatDateVN(l.stockNextDate)}: ${num(l.stockNextQty)}` : "—"}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{idle == null ? "—" : `${idle} ngày`}</td>
                    <td className={cn(td, "text-xs")}>
                      {l.stockNote}
                      <span className="block text-ink2">{l.stockByName}</span>
                    </td>
                    <td className={td}>
                      <button onClick={() => setPoCode(l.poCode)} className={button}>Sửa</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {poCode && <LineStateDialog poCode={poCode} onClose={() => setPoCode(null)} />}
    </div>
  );
}

export function CancelledOrders() {
  const [poCode, setPoCode] = useState<string | null>(null);
  const { run, busy } = useLineAction();
  const { data, error, isLoading } = useQuery({
    queryKey: ["po-line-state", "cancelled"],
    queryFn: () => getJson<{ cancellations: Cancellation[] }>("/api/shipping-status/line-state?view=cancelled"),
  });
  const rows = data?.cancellations ?? [];
  const active = rows.filter((r) => !r.revokedAt);
  const total = active.reduce((s, r) => s + Number(r.value), 0);

  async function exportExcel() {
    const XLSX = await import("xlsx");
    const sheet = XLSX.utils.json_to_sheet(
      rows.map((r) => ({
        "Số PO": r.line.poCode,
        "Khách": r.line.customerCode ?? "",
        "NVKD": r.line.salesEmployee?.name ?? "",
        "Mã hàng": r.line.itemCode ?? "",
        "Tên hàng": r.line.itemName ?? "",
        "SL huỷ": Number(r.qty),
        "Giá trị huỷ": Number(r.value),
        "Lý do": REASONS[r.reason] ?? r.reason,
        "Nguồn": SOURCES[r.source] ?? r.source,
        "Ghi chú": r.note ?? "",
        "Người huỷ": r.createdByName,
        "Ngày huỷ": formatDateVN(r.createdAt),
        "Hàng dư": r.stockStatus ? STOCK_STATUSES[r.stockStatus] : "",
        "Đã khôi phục": r.revokedAt ? `${formatDateVN(r.revokedAt)} (${r.revokedByName ?? ""})` : "",
      }))
    );
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Hàng đã huỷ");
    XLSX.writeFile(book, "hang-da-huy.xlsx");
  }

  async function restore(r: Cancellation) {
    if (!(await confirmDialog(`Khôi phục phần huỷ của ${r.line.itemCode ?? ""} trong PO ${r.line.poCode}? Số này trở lại phần còn nợ.`))) return;
    await run({ action: "restore", cancellationId: r.id }, "Đã khôi phục");
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <PoSearch onOpen={setPoCode} />
        <button onClick={exportExcel} disabled={!rows.length} className={button}>Xuất Excel</button>
      </div>
      <p className="text-xs text-ink2">Đang huỷ: {active.length} lần, {formatCurrencyVND(total)}. Giá trị PO đã nhận giữ nguyên.</p>
      {error && <p className="text-sm text-alert">{(error as Error).message}</p>}
      {isLoading && <p className="text-sm text-ink2">Đang tải...</p>}
      {data && !rows.length && <p className="text-sm text-ink2">Chưa huỷ dòng nào.</p>}
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-gray-200/80">
          <table className="min-w-full">
            <thead>
              <tr>
                {["Số PO", "Khách", "Mã / tên hàng", "SL huỷ", "Giá trị", "Lý do", "Người huỷ", "Hàng dư", ""].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={cn("border-t border-gray-200/60", r.revokedAt && "opacity-50")}>
                  <td className={cn(td, "font-mono text-xs whitespace-nowrap")}>{r.line.poCode}</td>
                  <td className={td}>
                    {r.line.customerCode ?? "—"}
                    <span className="block text-xs text-ink2">{r.line.salesEmployee?.name}</span>
                  </td>
                  <td className={td}>
                    <span className="font-mono text-xs">{r.line.itemCode ?? "—"}</span>
                    <span className="block text-xs text-ink2">{r.line.itemName}</span>
                  </td>
                  <td className={td}>{num(r.qty)}</td>
                  <td className={cn(td, "whitespace-nowrap")}>{formatCurrencyVND(r.value)}</td>
                  <td className={cn(td, "text-xs")}>
                    {REASONS[r.reason] ?? r.reason} · {SOURCES[r.source] ?? r.source}
                    {r.note && <span className="block text-ink2">{r.note}</span>}
                  </td>
                  <td className={cn(td, "text-xs whitespace-nowrap")}>
                    {r.createdByName}
                    <span className="block text-ink2">{formatDateVN(r.createdAt)}</span>
                  </td>
                  <td className={td}>
                    <select
                      aria-label="Xử lý hàng dư"
                      value={r.stockStatus ?? ""}
                      disabled={busy || !!r.revokedAt}
                      onChange={(e) => e.target.value && run({ action: "stockStatus", cancellationId: r.id, stockStatus: e.target.value }, "Đã ghi")}
                      className={cn(input, "text-xs")}
                    >
                      <option value="">Chưa ghi</option>
                      {Object.entries(STOCK_STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </td>
                  <td className={cn(td, "text-xs")}>
                    {r.revokedAt ? `Đã khôi phục ${formatDateVN(r.revokedAt)}` : <button disabled={busy} onClick={() => restore(r)} className={button}>Khôi phục</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {poCode && <LineStateDialog poCode={poCode} onClose={() => setPoCode(null)} />}
    </div>
  );
}
