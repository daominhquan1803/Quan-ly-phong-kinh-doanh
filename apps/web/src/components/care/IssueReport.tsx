"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn, formatDateVN } from "@/lib/utils";
import { CARE_CHANNELS, CARE_CHANNEL_LABEL, CARE_OUTCOME_LABEL, type CareChannelKey, type CareOutcomeKey } from "@/lib/customer-care";
import type { TeamIssue } from "@/lib/customer-care-team";
import { PhotoPicker, PhotoThumbs } from "./CarePhotos";

type Log = { id: string; outcome: CareOutcomeKey; channel: CareChannelKey; note: string | null; createdAt: string; employee: { name: string }; photos: { id: string }[] };

const field = "w-full rounded-lg border border-gray-200/40 bg-transparent px-3 py-1.5 text-sm text-ink";
const chip = (active: boolean) => cn("rounded-full border px-3 py-1 text-xs", active ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-300" : "border-gray-200/40 text-ink2 hover:bg-white/5");
const ymd = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

/** Khung báo cáo xử lý 1 vấn đề: các lần ghi từ lúc phát sinh + form "Đang xử lý" / "Đã xử lý xong". */
export function IssueReport({ issue, onDone }: { issue: TeamIssue; onDone: () => void }) {
  const queryClient = useQueryClient();
  const history = useQuery({
    queryKey: ["care-history", issue.customerId, "issue"],
    queryFn: async () => {
      const res = await fetch(`/api/customer-care?customerId=${issue.customerId}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Không tải được lịch sử");
      return json as { logs: Log[] };
    },
  });
  // 404 = khách thường (không phải khách trọng điểm)
  const key = useQuery({
    queryKey: ["key-contacts", issue.customerId, "care"],
    queryFn: async () => {
      const res = await fetch(`/api/key-accounts/${issue.customerId}/contacts`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Không tải được người liên hệ");
      return (await res.json()) as { contacts: { id: string; name: string; active: boolean }[] };
    },
  });
  const logs = (history.data?.logs ?? []).filter((l) => l.createdAt >= issue.since);
  const firstReport = !logs.some((l) => l.outcome === "IN_PROGRESS");

  const [channel, setChannel] = useState<CareChannelKey>("CALL");
  const [done, setDone] = useState(false);
  const [cause, setCause] = useState("");
  const [action, setAction] = useState("");
  const [due, setDue] = useState("");
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [contactId, setContactId] = useState("");
  const [nextContent, setNextContent] = useState("");
  const [nextDue, setNextDue] = useState("");
  const needKey = done && !!key.data;

  const save = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/customer-care", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: issue.customerId,
          channel,
          outcome: done ? "RESOLVED" : "IN_PROGRESS",
          note: [cause.trim() && `Nguyên nhân: ${cause.trim()}`, `Đã làm: ${action.trim()}`].filter(Boolean).join("\n"),
          followUpDays: done ? null : Math.round((Date.parse(due) - Date.parse(ymd(Date.now()))) / 86_400_000),
          photoIds,
          contactId: needKey ? contactId || null : null,
          nextAction: needKey ? { content: nextContent, dueDate: nextDue } : null,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Không lưu được");
    },
    onSuccess: () => {
      for (const k of ["care-history", "care-team", "care-overview", "care-plan"]) queryClient.invalidateQueries({ queryKey: [k] });
      onDone();
    },
  });

  const ready =
    !history.isLoading &&
    !key.isLoading &&
    !!action.trim() &&
    (!firstReport || !!cause.trim()) &&
    (done ? photoIds.length > 0 : due > ymd(Date.now())) &&
    (!needKey || (!!contactId && !!nextContent.trim() && !!nextDue));

  return (
    <div className="mt-1 w-full space-y-3 rounded-xl border border-gray-200/30 p-3">
      {history.isLoading && <p className="text-xs text-muted-foreground">Đang tải lịch sử...</p>}
      {history.error && <p className="text-xs text-alert">{(history.error as Error).message}</p>}
      {logs.map((l) => (
        <div key={l.id} className="text-xs">
          <p className="text-muted-foreground">
            {formatDateVN(l.createdAt)} · {l.employee.name} · {CARE_CHANNEL_LABEL[l.channel]} · <span className="text-ink2">{CARE_OUTCOME_LABEL[l.outcome]}</span>
          </p>
          {l.note && <p className="whitespace-pre-line text-ink">{l.note}</p>}
          <PhotoThumbs ids={l.photos.map((p) => p.id)} />
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" aria-pressed={!done} className={chip(!done)} onClick={() => setDone(false)}>Đang xử lý</button>
        <button type="button" aria-pressed={done} className={chip(done)} onClick={() => setDone(true)}>Đã xử lý xong</button>
        <span className="mx-1 h-4 border-l border-gray-200/30" />
        {CARE_CHANNELS.map((c) => (
          <button key={c} type="button" aria-pressed={channel === c} className={chip(channel === c)} onClick={() => setChannel(c)}>{CARE_CHANNEL_LABEL[c]}</button>
        ))}
      </div>
      <label className="block text-xs text-muted-foreground">
        Nguyên nhân {firstReport ? "(bắt buộc)" : "(không bắt buộc)"}
        <textarea className={field} rows={2} maxLength={230} value={cause} onChange={(e) => setCause(e.target.value)} />
      </label>
      <label className="block text-xs text-muted-foreground">
        Đã làm gì (bắt buộc)
        <textarea className={field} rows={2} maxLength={230} value={action} onChange={(e) => setAction(e.target.value)} />
      </label>
      {!done && (
        <label className="block text-xs text-muted-foreground">
          Ngày hẹn làm tiếp (bắt buộc)
          <input type="date" className={field} min={ymd(Date.now() + 86_400_000)} max={ymd(Date.now() + 365 * 86_400_000)} value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
      )}
      {needKey && (
        <div className="space-y-2">
          <select aria-label="Người đã liên hệ" className={cn(field, "bg-card")} value={contactId} onChange={(e) => setContactId(e.target.value)}>
            <option value="">Chọn người đã liên hệ (khách trọng điểm)</option>
            {key.data!.contacts.filter((c) => c.active).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <input aria-label="Việc tiếp theo" placeholder="Việc tiếp theo" className={field} maxLength={1000} value={nextContent} onChange={(e) => setNextContent(e.target.value)} />
          <input aria-label="Hạn việc tiếp theo" type="date" className={field} value={nextDue} onChange={(e) => setNextDue(e.target.value)} />
        </div>
      )}
      <div>
        <p className="text-xs text-muted-foreground">Ảnh minh chứng {done ? "(bắt buộc)" : "(không bắt buộc)"}</p>
        <PhotoPicker ids={photoIds} onChange={setPhotoIds} />
      </div>
      {save.error && <p className="text-xs text-alert">{(save.error as Error).message}</p>}
      <button type="button" disabled={!ready || save.isPending} onClick={() => save.mutate()} className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-40">
        {save.isPending ? "Đang lưu..." : "Lưu báo cáo"}
      </button>
    </div>
  );
}
