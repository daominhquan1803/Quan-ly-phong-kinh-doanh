"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Paperclip, X } from "lucide-react";
import { compressImage } from "@/lib/client-image";
import { cn } from "@/lib/utils";
import {
  FLAG_LABEL,
  MAX_TASK_FILES,
  PRIORITY_LABEL,
  STATUS_LABEL,
  TYPE_LABEL,
  UNKNOWN_DATE_REASON,
  canDo,
  hasUnknownPhoto,
  needsPhotoDate,
  isOverdue,
  takenDateFrom,
  type DateFlag,
  type TaskPriority,
  type TaskStatus,
  type TaskType,
} from "@/lib/tasks";

export const INPUT = "w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-2 text-sm text-ink";
export const BTN = "rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-ink hover:bg-white/5 disabled:opacity-40";
export const BTN_MAIN = "rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-black hover:bg-amber-400 disabled:opacity-40";

export const fmtTime = (v: string) =>
  new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(v));

export async function api<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Không thực hiện được");
  return json as T;
}

interface FileInfo {
  id: string;
  fileName: string;
  mimeType: string;
  takenDate: string | null;
  dateFlag: DateFlag | null;
}
interface Detail {
  manager: boolean;
  mine: boolean;
  task: {
    id: string;
    title: string;
    description: string | null;
    criteria: string;
    type: TaskType;
    priority: TaskPriority;
    source: "MANAGER" | "SALLY";
    status: TaskStatus;
    dueAt: string;
    assignee: { name: string };
    createdBy: { name: string };
    customer: { name: string } | null;
    reports: {
      id: string;
      result: string;
      amount: string | null;
      links: string[];
      createdAt: string;
      approved: boolean | null;
      reviewNote: string | null;
      files: FileInfo[];
    }[];
    events: { id: string; actorLabel: string; action: string; toStatus: TaskStatus | null; note: string | null; createdAt: string }[];
  };
}

const ACTION_LABEL: Record<string, string> = {
  CREATE: "Giao việc",
  EDIT: "Sửa",
  START: "Bắt đầu làm",
  SUBMIT: "Báo xong",
  APPROVE: "Duyệt đạt",
  RETURN: "Trả lại",
  CANCEL: "Hủy",
};

function Files({ files }: { files: FileInfo[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {files.map((f) => (
        <a key={f.id} href={`/api/tasks/files/${f.id}`} target="_blank" rel="noreferrer" className="block text-[11px] text-muted2">
          {f.mimeType.startsWith("image/") ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/tasks/files/${f.id}`} alt={f.fileName} loading="lazy" className="h-24 w-24 rounded-md border border-white/10 object-cover" />
          ) : (
            <span className="flex items-center gap-1 rounded-md border border-white/10 px-2 py-1">
              <Paperclip className="h-3 w-3" /> {f.fileName}
            </span>
          )}
          {f.dateFlag && (
            <span className={cn("mt-0.5 block", f.dateFlag === "OK" ? "text-muted2" : "text-alert")}>
              {FLAG_LABEL[f.dateFlag]}
              {f.takenDate && f.dateFlag === "STALE" ? ` (${f.takenDate})` : ""}
            </span>
          )}
        </a>
      ))}
    </div>
  );
}

function SubmitForm({ id, type, onDone }: { id: string; type: TaskType; onDone: () => void }) {
  const [result, setResult] = useState("");
  const [amount, setAmount] = useState("");
  const [links, setLinks] = useState("");
  const [files, setFiles] = useState<FileInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function add(list: File[]) {
    setError("");
    setBusy(true);
    try {
      let count = files.length;
      for (const f of list) {
        if (count >= MAX_TASK_FILES) throw new Error(`Tối đa ${MAX_TASK_FILES} file`);
        const image = f.type.startsWith("image/");
        const fd = new FormData();
        if (image) {
          // Đọc ngày chụp từ file GỐC: nén ảnh làm mất EXIF.
          const header = new Uint8Array(await f.slice(0, 256 * 1024).arrayBuffer());
          fd.append("takenDate", takenDateFrom(header, f.name) ?? "");
          fd.append("file", await compressImage(f), f.name);
        } else fd.append("file", f);
        const { file } = await api<{ file: FileInfo }>("/api/tasks/files", { method: "POST", body: fd });
        setFiles((cur) => [...cur, { ...file, dateFlag: null }]);
        count++;
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    setError("");
    setBusy(true);
    try {
      await api(`/api/tasks/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          action: "submit",
          result,
          amount: type === "DEBT" && amount !== "" ? Number(amount) : null,
          links: links.split(/\s+/).filter(Boolean),
          fileIds: files.map((f) => f.id),
        }),
      });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const undated = needsPhotoDate(type) ? files.filter((f) => f.mimeType.startsWith("image/") && !f.takenDate) : [];

  return (
    <div
      className="space-y-2 rounded-xl border border-amber-500/30 p-3"
      onPaste={(e) => {
        const pasted = Array.from(e.clipboardData.files);
        if (pasted.length) {
          e.preventDefault();
          void add(pasted);
        }
      }}
    >
      <p className="text-sm font-semibold text-ink">Báo xong</p>
      <textarea aria-label="Kết quả" rows={3} value={result} onChange={(e) => setResult(e.target.value)} placeholder="Kết quả đã làm (bắt buộc)" className={INPUT} />
      {type === "DEBT" && (
        <div>
          <input aria-label="Số tiền thu được" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} placeholder="Số tiền thu được (đồng), chưa thu được ghi 0" className={INPUT} />
          {amount && <p className="mt-1 text-xs text-muted2">{Number(amount).toLocaleString("vi-VN")} đ</p>}
        </div>
      )}
      <textarea aria-label="Link" rows={1} value={links} onChange={(e) => setLinks(e.target.value)} placeholder="Link bằng chứng (nếu có)" className={INPUT} />
      <Files files={files} />
      {files.length > 0 && (
        <button type="button" className="text-xs text-muted2 underline" onClick={() => setFiles([])}>
          Gỡ hết file
        </button>
      )}
      {undated.length > 0 && (
        <p role="alert" className="text-xs text-alert">
          {undated.map((f) => f.fileName).join(", ")}: không rõ ngày chụp, sẽ KHÔNG được duyệt. Chụp bằng camera, hoặc gửi file ảnh chụp màn hình gốc (tên file có ngày).
        </p>
      )}
      <input
        type="file"
        multiple
        aria-label="Thêm ảnh hoặc file"
        accept="image/*,.pdf,.xlsx,.xls,.docx,.doc"
        disabled={busy}
        onChange={(e) => {
          void add(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
        className="text-xs text-muted2"
      />
      {error && <p role="alert" className="text-xs text-alert">{error}</p>}
      <button type="button" disabled={busy} onClick={send} className={BTN_MAIN}>
        {busy ? "Đang gửi..." : "Gửi duyệt"}
      </button>
    </div>
  );
}

export function TaskDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const client = useQueryClient();
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [newDue, setNewDue] = useState("");
  const { data, error: loadError } = useQuery({ queryKey: ["tasks", "detail", id], queryFn: () => api<Detail>(`/api/tasks/${id}`) });

  const refresh = () => client.invalidateQueries({ queryKey: ["tasks"] });
  async function act(body: Record<string, unknown>) {
    setError("");
    try {
      await api(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      setNote("");
      setNewDue("");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const t = data?.task;
  const pending = t?.reports.find((r) => r.approved === null);
  const blocked = !!pending && !!t && needsPhotoDate(t.type) && hasUnknownPhoto(pending.files);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Chi tiết việc"
        className="h-full w-full max-w-xl overflow-y-auto border-l border-white/10 bg-navy-900 p-4 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-base font-bold text-ink">{t?.title ?? "Đang tải..."}</h2>
          <button type="button" aria-label="Đóng" onClick={onClose} className="text-muted2 hover:text-ink">
            <X className="h-5 w-5" />
          </button>
        </div>
        {loadError && <p className="text-sm text-alert">{(loadError as Error).message}</p>}
        {data && t && (
          <>
            <div className="space-y-1 text-xs text-muted2">
              <p>
                <span className={cn("font-semibold", isOverdue(t) ? "text-alert" : "text-ink")}>
                  {STATUS_LABEL[t.status]}
                  {isOverdue(t) && " · Quá hạn"}
                </span>
                {" · "}Hạn {fmtTime(t.dueAt)}
              </p>
              <p>
                {TYPE_LABEL[t.type]} · Ưu tiên {PRIORITY_LABEL[t.priority].toLowerCase()} · {t.assignee.name}
              </p>
              <p>Giao bởi {t.source === "SALLY" ? "Sally (Zalo)" : t.createdBy.name}</p>
              {t.customer && <p>Khách: {t.customer.name}</p>}
            </div>
            {t.description && <p className="whitespace-pre-wrap text-sm text-ink">{t.description}</p>}
            <p className="whitespace-pre-wrap text-sm text-ink">
              <span className="text-muted2">Cần đạt: </span>
              {t.criteria}
            </p>

            {t.reports.map((r) => (
              <div key={r.id} className="space-y-2 rounded-xl border border-white/10 p-3">
                <p className="text-xs text-muted2">
                  Báo cáo {fmtTime(r.createdAt)} · {r.approved === null ? "Chờ duyệt" : r.approved ? "Đạt" : "Trả lại"}
                </p>
                <p className="whitespace-pre-wrap text-sm text-ink">{r.result}</p>
                {r.amount !== null && <p className="text-sm text-ink">Số tiền: {Number(r.amount).toLocaleString("vi-VN")} đ</p>}
                {r.links.map((l) => (
                  <a key={l} href={l} target="_blank" rel="noreferrer noopener" className="block break-all text-xs text-amber-400 underline">
                    {l}
                  </a>
                ))}
                <Files files={r.files} />
                {r.reviewNote && <p className="text-xs text-alert">Ghi chú duyệt: {r.reviewNote}</p>}
              </div>
            ))}

            {data.mine && canDo("start", t.status) && (
              <button type="button" className={BTN} onClick={() => act({ action: "start" })}>
                Bắt đầu làm
              </button>
            )}
            {data.mine && canDo("submit", t.status) && <SubmitForm id={t.id} type={t.type} onDone={refresh} />}

            {data.manager && canDo("approve", t.status) && (
              <div className="space-y-2 rounded-xl border border-white/10 p-3">
                {blocked && <p className="text-xs text-alert">{UNKNOWN_DATE_REASON}: không duyệt được. Bấm Trả lại.</p>}
                <textarea aria-label="Lý do trả lại" rows={2} value={note || (blocked ? UNKNOWN_DATE_REASON : "")} onChange={(e) => setNote(e.target.value)} placeholder="Lý do trả lại (bắt buộc khi trả)" className={INPUT} />
                <label className="block text-xs text-muted2">
                  Hạn mới (bỏ trống nếu giữ hạn cũ)
                  <input type="datetime-local" value={newDue} onChange={(e) => setNewDue(e.target.value)} className={INPUT} />
                </label>
                <div className="flex gap-2">
                  <button type="button" disabled={blocked} className={BTN_MAIN} onClick={() => act({ action: "approve" })}>
                    Đạt
                  </button>
                  <button
                    type="button"
                    className={BTN}
                    onClick={() => act({ action: "return", note: note || (blocked ? UNKNOWN_DATE_REASON : ""), ...(newDue ? { dueAt: new Date(newDue).toISOString() } : {}) })}
                  >
                    Trả lại
                  </button>
                </div>
              </div>
            )}

            {data.manager && canDo("cancel", t.status) && (
              <button
                type="button"
                className="text-xs text-muted2 underline"
                onClick={() => {
                  const why = window.prompt("Lý do hủy việc?");
                  if (why?.trim()) void act({ action: "cancel", note: why });
                }}
              >
                Hủy việc này
              </button>
            )}
            {error && <p role="alert" className="text-xs text-alert">{error}</p>}

            <div className="border-t border-white/10 pt-3">
              <p className="text-xs font-semibold text-ink">Lịch sử</p>
              <ul className="mt-1 space-y-1 text-xs text-muted2">
                {t.events.map((e) => (
                  <li key={e.id}>
                    {fmtTime(e.createdAt)} · {e.actorLabel} · {ACTION_LABEL[e.action] ?? e.action}
                    {e.note ? `: ${e.note}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
