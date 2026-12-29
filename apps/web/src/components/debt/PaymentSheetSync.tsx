"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { formatCurrencyVND, formatDateVN } from "@/lib/utils";

type Tx = { paymentDate: string | null; customerCode: string | null; customerName: string | null; amount: number };
const describe = (r: Tx) => `${formatDateVN(r.paymentDate)} · ${r.customerName ?? r.customerCode ?? "—"} · ${formatCurrencyVND(r.amount)}`;

interface SyncResult {
  updated: (Tx & { rowNumber: number })[];
  held: (Tx & { rowNumber: number })[];
  removals: (Tx & { id: string; manual: boolean })[];
  newRows: { rowNumber: number; paymentDate: string | null; customerCode: string | null; customerName: string | null; amount: number }[];
  errors: { rowNumber: number; message: string }[];
  fuzzyDuplicates: { rowNumber: number; amount: number; customerCode: string | null }[];
}

/** Nút đọc Google Sheet tiền về: bấm lần đầu chỉ xem trước, xác nhận mới ghi. */
export function PaymentSheetSync() {
  const queryClient = useQueryClient();
  const [result, setResult] = useState<(SyncResult & { saved: boolean }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = useQuery({
    queryKey: ["debt-payment-sheet"],
    queryFn: async () => {
      const res = await fetch("/api/debt/payment-sheet");
      if (!res.ok) throw new Error("Không tải được trạng thái Google Sheet");
      return (await res.json()) as { configured: boolean; last: { createdAt: string; createdCount: number } | null };
    },
  });
  if (!status.data?.configured) return null;
  const last = status.data.last;

  async function sync(dryRun: boolean, removeIds: string[] = []) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/debt/payment-sheet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun, removeIds }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Không đọc được Google Sheet");
      setResult({ ...json, saved: !dryRun });
      if (!dryRun) {
        await Promise.all(
          ["debt-invoices", "debt-summary", "debt-unmatched-payments", "debt-payment-sheet"].map((key) =>
            queryClient.invalidateQueries({ queryKey: [key] })
          )
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không đọc được Google Sheet");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => sync(true)}
          disabled={busy}
          className="flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 font-semibold text-emerald-400 disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" />
          {busy ? "Đang đọc..." : "Cập nhật từ Google Sheet"}
        </button>
        <span className="text-muted2">
          {last ? `Lần gần nhất có khoản mới: ${new Date(last.createdAt).toLocaleString("vi-VN")} (${last.createdCount} khoản)` : "Chưa ghi khoản nào từ sheet"}
        </span>
      </div>
      {error && <p role="alert" className="text-alert">{error}</p>}
      {result && (
        <div className="max-h-72 space-y-1 overflow-y-auto rounded-xl border border-white/10 bg-black/40 p-3">
          <p className="font-semibold text-ink">
            {result.saved ? "Đã ghi" : "Sẽ ghi"} {result.newRows.length} khoản mới
          </p>
          {result.newRows.map((r) => (
            <p key={r.rowNumber} className="text-muted2">
              Dòng {r.rowNumber}: {formatDateVN(r.paymentDate)} · {r.customerName ?? r.customerCode ?? "—"} ·{" "}
              <span className="font-mono text-ink">{formatCurrencyVND(r.amount)}</span>
            </p>
          ))}
          {result.fuzzyDuplicates.map((r) => (
            <p key={r.rowNumber} className="text-amber-400">
              Dòng {r.rowNumber}: bỏ qua vì nghi trùng khoản đã ghi ({r.customerCode ?? "—"}, {formatCurrencyVND(r.amount)})
            </p>
          ))}
          {result.errors.map((r) => (
            <p key={`e${r.rowNumber}`} className="text-alert">
              Dòng {r.rowNumber}: {r.message}
            </p>
          ))}
          {result.updated.map((r) => (
            <p key={`u${r.rowNumber}`} className="text-muted2">
              Dòng {r.rowNumber}: {result.saved ? "đã" : "sẽ"} cập nhật nội dung ({describe(r)})
            </p>
          ))}
          {result.removals.map((r) => (
            <p key={r.id} className="text-alert">
              Không còn trên sheet (đã sửa hoặc xoá): {describe(r)}
              {r.manual && " · đã xử lý tay trong app, gỡ sẽ mất phần đó"}
            </p>
          ))}
          {result.held.map((r) => (
            <p key={`h${r.rowNumber}`} className="text-amber-400">
              Dòng {r.rowNumber}: chờ xác nhận gỡ khoản cũ rồi mới ghi ({describe(r)})
            </p>
          ))}
          <div className="flex flex-wrap gap-2">
            {!result.saved && result.newRows.length + result.updated.length > 0 && (
              <button
                type="button"
                onClick={() => sync(false)}
                disabled={busy}
                className="rounded-lg border border-emerald-500/50 px-3 py-1 font-semibold text-emerald-400 disabled:opacity-50"
              >
                Ghi {result.newRows.length} khoản mới, sửa {result.updated.length}
              </button>
            )}
            {result.removals.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Gỡ ${result.removals.length} khoản tiền về đã ghi và cập nhật lại theo sheet?`)) {
                    sync(false, result.removals.map((r) => r.id));
                  }
                }}
                disabled={busy}
                className="rounded-lg border border-brandRed-500/50 px-3 py-1 font-semibold text-alert disabled:opacity-50"
              >
                Gỡ {result.removals.length} khoản và cập nhật theo sheet
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
