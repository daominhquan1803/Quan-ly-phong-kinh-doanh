"use client";

import { useState } from "react";
import { LOST_REASONS } from "@/lib/new-customer";

interface Info {
  canEdit: boolean;
  users: { id: string; name: string }[];
  title: string;
  product: string | null;
  status: string;
  nextAction: string | null;
  nextActionAt: string | null;
  nextOwnerId: string | null;
  lostReason: string | null;
  lostNote: string | null;
}

const FIELD = "w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-xs text-ink";
const vnDate = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 10) : "");

/** Nút ghi "Việc tiếp theo + ngày hẹn" (đơn mở) hoặc "Lý do thua" (đơn thua), dùng <dialog> của trình duyệt. */
export function FollowUpButton({ quoteId, label, onSaved }: { quoteId: string; label: string; onSaved: () => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const url = `/api/quotes/${quoteId}/follow-up`;

  async function open() {
    setError("");
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (res.ok) setInfo(data);
    else setError(data.error ?? "Không tải được");
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    const form = Object.fromEntries(new FormData(e.currentTarget));
    const res = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: info?.status === "LOST" ? "lost" : "next", ...form }),
    });
    setSaving(false);
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error ?? "Không lưu được");
    setInfo(null);
    onSaved();
  }

  return (
    <>
      <button type="button" onClick={open} className="text-left text-xs text-amber-300 hover:underline">
        {label}
      </button>
      {error && !info && <p className="text-xs text-alert">{error}</p>}
      {info && (
        <dialog
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onClose={() => setInfo(null)}
          className="w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-white/10 bg-neutral-900 p-4 text-ink backdrop:bg-black/60"
        >
          <form onSubmit={save} className="space-y-3 text-xs">
            <div>
              <p className="font-semibold">{info.title}</p>
              {info.product && <p className="text-muted2">{info.product}</p>}
            </div>
            {info.status === "LOST" ? (
              <>
                <label className="block space-y-1">
                  <span>Lý do thua</span>
                  <select name="lostReason" defaultValue={info.lostReason ?? "OTHER"} className={FIELD}>
                    {Object.entries(LOST_REASONS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span>Ghi chú (bắt buộc nếu chọn Khác)</span>
                  <textarea name="lostNote" defaultValue={info.lostNote ?? ""} maxLength={500} rows={3} className={FIELD} />
                </label>
              </>
            ) : (
              <>
                <label className="block space-y-1">
                  <span>Việc tiếp theo</span>
                  <textarea name="nextAction" defaultValue={info.nextAction ?? ""} required minLength={3} maxLength={300} rows={2} className={FIELD} />
                </label>
                <label className="block space-y-1">
                  <span>Ngày hẹn</span>
                  <input type="date" name="nextActionAt" defaultValue={vnDate(info.nextActionAt)} min={vnDate(new Date().toISOString())} required className={FIELD} />
                </label>
                <label className="block space-y-1">
                  <span>Người làm</span>
                  <select name="nextOwnerId" defaultValue={info.nextOwnerId ?? ""} required className={FIELD}>
                    <option value="">-- Chọn --</option>
                    {info.users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {!info.canEdit && <p className="text-muted2">Chỉ người phụ trách báo giá hoặc quản trị được sửa.</p>}
            {error && <p className="text-alert">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setInfo(null)} className="rounded-lg border border-white/10 px-3 py-1.5">
                Đóng
              </button>
              {info.canEdit && (
                <button type="submit" disabled={saving} className="rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-black disabled:opacity-50">
                  {saving ? "Đang lưu..." : "Lưu"}
                </button>
              )}
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}
