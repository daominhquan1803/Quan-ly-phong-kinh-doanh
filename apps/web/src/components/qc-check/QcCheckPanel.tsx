"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EmptyState, Skeleton } from "@/components/ux/states";

interface Row { amisOrderId: number; orderNo: string; customerName: string; employeeCode: string | null; conclusion: string; codes: string[]; lastSentAt: string | null; checkedAt: string }
interface Data { canEdit: boolean; setting: { enabled: boolean; dryRun: boolean; ownerName: string | null }; rows: Row[] }
interface Run { conclusion: string; text: string }

const BTN = "px-3 py-1.5 rounded-lg border border-white/10 text-xs font-semibold text-ink hover:bg-white/5 disabled:opacity-50";
const fmt = (s: string | null) => (s ? new Date(s).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—");
const tone = (c: string) => (c === "ĐỦ THÔNG TIN" ? "text-emerald-400" : c === "CHƯA ĐỦ" ? "text-amber-400" : "text-muted2");

export function QcCheckPanel() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<Data>({ queryKey: ["qc-check"], queryFn: () => fetch("/api/qc-check").then((r) => r.json()), refetchInterval: 60_000 });
  const [runs, setRuns] = useState<Record<number, Run | string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState("");

  async function save(patch: { enabled?: boolean; dryRun?: boolean }) {
    setErr("");
    const r = await fetch("/api/qc-check", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    if (!r.ok) setErr((await r.json().catch(() => ({}))).error ?? "Lưu không được");
    qc.invalidateQueries({ queryKey: ["qc-check"] });
  }

  async function run(id: number) {
    setBusy(id);
    const r = await fetch(`/api/qc-check/${id}`, { method: "POST" });
    const j = await r.json().catch(() => ({}));
    setRuns((p) => ({ ...p, [id]: r.ok ? j : j.error ?? "Lỗi" }));
    setBusy(null);
  }

  if (isLoading || !data) return <Skeleton rows={4} />;
  const { setting, rows, canEdit } = data;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/10 p-4 space-y-2">
        <div className="flex flex-wrap items-center gap-4 text-sm text-ink">
          <label className="flex items-center gap-2"><input type="checkbox" checked={setting.enabled} disabled={!canEdit} onChange={(e) => save({ enabled: e.target.checked })} /> Tự kiểm tra và gửi Zalo (15 phút/lần, 7h–18h, T2–T7)</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={setting.dryRun} disabled={!canEdit} onChange={(e) => save({ dryRun: e.target.checked })} /> Chạy thử: chỉ gửi riêng {setting.ownerName ?? "người bật công tắc"}</label>
        </div>
        <p className="text-xs text-muted2">
          Chỉ quản trị hệ thống bật/tắt; người bấm lưu sẽ là người nhận tin chạy thử. Tin không chứa giá và công nợ; chỉ gửi lại khi mã trong đơn hoặc kết quả đổi.
        </p>
        {err && <p className="text-xs text-red-400">{err}</p>}
      </div>

      {rows.length === 0 ? (
        <EmptyState title={setting.enabled ? "Chưa có đơn nháp nào được kiểm — đang chờ lượt quét kế tiếp." : "Công tắc đang tắt — bật để bắt đầu quét đơn nháp trên AMIS."} />
      ) : (
        <div className="space-y-2">
          {rows.map((r) => {
            const run1 = runs[r.amisOrderId];
            return (
              <div key={r.amisOrderId} className="rounded-2xl border border-white/10 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-ink">{r.orderNo} · {r.customerName}</div>
                    <div className="text-xs text-muted2">{r.codes.length} mã · NVKD {r.employeeCode ?? "—"} · quét {fmt(r.checkedAt)} · gửi {fmt(r.lastSentAt)}</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`text-xs font-bold ${tone(typeof run1 === "object" ? run1.conclusion : r.conclusion)}`}>{typeof run1 === "object" ? run1.conclusion : r.conclusion}</span>
                    <button className={BTN} disabled={busy === r.amisOrderId} onClick={() => run(r.amisOrderId)}>{busy === r.amisOrderId ? "Đang kiểm…" : "Kiểm tra QC"}</button>
                  </div>
                </div>
                {typeof run1 === "string" && <p className="text-xs text-red-400">{run1}</p>}
                {typeof run1 === "object" && <pre className="whitespace-pre-wrap text-xs text-muted2">{run1.text}</pre>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
