"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

type Status = { lock: { version: number; lockedAt: string; lockedByName: string } | null; warnings: string[]; people: { userId: string; name: string; note: string }[] };
const btn = "text-xs font-medium rounded-xl border border-white/10 bg-card text-ink py-2 px-3 hover:bg-white/5 disabled:opacity-50";
const field = "w-full text-xs bg-card text-ink rounded-xl border border-white/10 py-2 px-3";

export function KpiLockBar({ year, month, isSystem }: { year: number; month: number; isSystem: boolean }) {
  const qc = useQueryClient();
  const [panel, setPanel] = useState<"lock" | "reopen" | "notes" | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { data } = useQuery({
    queryKey: ["kpi-lock", year, month],
    queryFn: async () => {
      const res = await fetch(`/api/kpi/lock?year=${year}&month=${month}`);
      if (!res.ok) throw new Error("Không tải được trạng thái chốt");
      return res.json() as Promise<Status>;
    },
  });

  async function send(method: string, url: string, body: object) {
    setBusy(true);
    setError("");
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
    if (!res.ok) {
      setError((await res.json().catch(() => null))?.error ?? "Không thực hiện được");
      return;
    }
    if (url === "/api/kpi/lock") setPanel(null);
    for (const key of ["kpi-lock", "kpi-report", "kpi-admin"]) await qc.invalidateQueries({ queryKey: [key] });
  }

  const lock = data?.lock;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-xs ${lock ? "text-emerald-400" : "text-amber-300"}`}>
          {lock ? `Đã chốt ngày ${new Date(lock.lockedAt).toLocaleDateString("vi-VN")} bởi ${lock.lockedByName}` : "Tạm tính (chưa chốt)"}
        </span>
        <a className={btn} href={`/api/kpi/export?year=${year}&month=${month}`}>Xuất Excel</a>
        {isSystem && data && !lock && <button className={btn} onClick={() => setPanel("notes")}>Nhận xét</button>}
        {isSystem && data && !lock && <button className={btn} onClick={() => setPanel("lock")}>Chốt KPI tháng</button>}
        {isSystem && lock && <button className={btn} onClick={() => setPanel("reopen")}>Mở chốt</button>}
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      {panel === "lock" && data && (
        <div className="glass-card border border-white/10 p-3 space-y-2 text-xs text-ink">
          <p>Điểm công nợ lấy theo công nợ tại lúc chốt.</p>
          {data.warnings.length > 0 && <ul className="list-disc pl-5 text-amber-300">{data.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          <button className={btn} disabled={busy} onClick={() => send("POST", "/api/kpi/lock", { year, month })}>Xác nhận chốt tháng {month}/{year}</button>
          <button className={btn} onClick={() => setPanel(null)}>Huỷ</button>
        </div>
      )}
      {panel === "reopen" && (
        <div className="glass-card border border-white/10 p-3 space-y-2">
          <input className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do mở chốt" />
          <button className={btn} disabled={busy || reason.trim().length < 3} onClick={() => send("DELETE", "/api/kpi/lock", { year, month, reason })}>Xác nhận mở chốt</button>
          <button className={btn} onClick={() => setPanel(null)}>Huỷ</button>
        </div>
      )}
      {panel === "notes" && data && !lock && (
        <div className="glass-card border border-white/10 p-3 space-y-2">
          {data.people.map((p) => (
            <label key={`${year}-${month}-${p.userId}`} className="block text-xs text-ink">
              {p.name}
              <textarea className={field} rows={2} defaultValue={p.note} onBlur={(e) => e.target.value !== p.note && send("PUT", "/api/kpi/notes", { year, month, userId: p.userId, note: e.target.value })} />
            </label>
          ))}
          <p className="text-xs text-muted2">Nhận xét tự lưu khi rời ô.</p>
          <button className={btn} onClick={() => setPanel(null)}>Đóng</button>
        </div>
      )}
    </div>
  );
}
