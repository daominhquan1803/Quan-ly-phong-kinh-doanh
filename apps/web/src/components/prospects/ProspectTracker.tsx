"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { getJson, useSend } from "@/components/key-accounts/api";
import { buttonClass, fieldClass } from "@/components/key-accounts/ui";
import { EmptyState } from "@/components/ux/states";
import { RESULTS, RESULT_LABEL } from "@/lib/prospect-labels";
import type { rowOf } from "@/lib/prospect-track-data";

type Row = ReturnType<typeof rowOf>;
const TRACK_LABEL: Record<string, string> = { ACTIVE: "Đang tiếp cận", WAITING_PROJECT: "Chờ dự án", RECLAIM_PROPOSED: "Đề xuất thu hồi", RECLAIMED: "Đã thu hồi", KEY: "Trọng điểm", LOST: "Dừng" };
const CHANNEL = { CALL: "Gọi điện", ZALO: "Zalo / nhắn tin", EMAIL: "Email", MEET: "Gặp trực tiếp", OTHER: "Khác" } as const;
const dmy = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
// Khách đã vào túi trọng điểm theo dõi riêng, không nằm trong "Tất cả".
const VIEWS = {
  ALL: { label: "Tất cả", match: (r: Row) => r.track !== "KEY" },
  LATE: { label: "Trễ mốc", match: (r: Row) => r.overdue },
  PROPOSED: { label: "Đề xuất thu hồi", match: (r: Row) => r.track === "RECLAIM_PROPOSED" },
  KEY: { label: "★ Túi trọng điểm", match: (r: Row) => r.track === "KEY" },
};

export function ProspectTracker() {
  const { data, error } = useQuery({ queryKey: ["prospects"], queryFn: () => getJson<{ rows: Row[]; canManage: boolean; pendingAdopt: number }>("/api/prospects") });
  const [who, setWho] = useState("");
  const [only, setOnly] = useState<keyof typeof VIEWS>("ALL");
  const [search, setSearch] = useState("");
  if (error) return <p className="text-sm text-alert">{(error as Error).message}</p>;
  if (!data) return <p className="text-sm text-muted-foreground">Đang tải...</p>;
  const people = [...new Set(data.rows.map((r) => r.assigneeName ?? "Chưa giao"))].sort();
  const q = plain(search.trim());
  const found = data.rows.filter((r) => (!who || (r.assigneeName ?? "Chưa giao") === who) && (!q || plain([r.companyName, r.industry, r.area].filter(Boolean).join(" ")).includes(q)));
  const rows = found.filter(VIEWS[only].match);
  return (
    <div className="space-y-3">
      {data.canManage && <Adopt pending={data.pendingAdopt} />}
      {data.rows.length === 0 && <EmptyState title="Chưa có khách tiềm năng nào chuyển sang app" />}
      {data.rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-ink">
          <select className={`${fieldClass} !w-auto`} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Tất cả NVKD</option>
            {people.map((p) => <option key={p}>{p}</option>)}
          </select>
          <input type="search" className={`${fieldClass} !w-64`} placeholder="Tìm khách, ngành, khu vực..." aria-label="Tìm khách" value={search} onChange={(e) => setSearch(e.target.value)} />
          {(Object.keys(VIEWS) as (keyof typeof VIEWS)[]).map((k) => (
            <button key={k} className={`rounded-lg border px-3 py-2 ${only === k ? "border-amber-500" : "border-gray-200/40"}`} onClick={() => setOnly(k)}>{VIEWS[k].label} ({found.filter(VIEWS[k].match).length})</button>
          ))}
        </div>
      )}
      {data.rows.length > 0 && rows.length === 0 && <EmptyState title={only === "KEY" && !q ? "Túi trọng điểm chưa có khách" : "Không tìm thấy khách"} />}
      <div className="grid gap-3 lg:grid-cols-2">
        {rows.map((r) => <Card key={r.id} r={r} canManage={data.canManage} />)}
      </div>
    </div>
  );
}

function Card({ r, canManage }: { r: Row; canManage: boolean }) {
  const [open, setOpen] = useState<"" | "step" | "admin" | "history">("");
  const closed = ["RECLAIMED", "KEY", "LOST"].includes(r.track);
  return (
    <div className={`rounded-2xl border-2 p-4 ${r.overdue ? "border-red-500/60" : r.track === "RECLAIM_PROPOSED" ? "border-amber-500/60" : "border-gray-200/30"}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="font-semibold text-ink">{r.companyName}</p>
        <span className="shrink-0 text-xs text-muted-foreground">{TRACK_LABEL[r.track] ?? r.track}</span>
      </div>
      <p className="text-xs text-muted-foreground">{r.assigneeName ?? "Chưa giao"} · {[r.industry, r.area].filter(Boolean).join(" · ")}{r.rank ? ` · hạng ${r.rank}` : ""} · nhận {dmy(r.receivedAt)}</p>
      <div className="mt-2 grid grid-cols-4 gap-1 text-center text-xs">
        {r.milestones.map((m) => (
          <div key={m.n} title={m.label} className={`rounded-lg border p-1 ${m.state === "LATE" ? "border-red-500 text-alert" : m.doneAt ? "border-emerald-500/60 text-emerald-400" : "border-gray-200/30 text-muted-foreground"}`}>
            <p className="font-semibold">Mốc {m.n}</p>
            <p>{m.doneAt ? `✓ ${dmy(m.doneAt)}` : `hạn ${dmy(m.dueAt)}`}</p>
            {m.state === "LATE" && <p>trễ {m.daysLate} ngày</p>}
          </div>
        ))}
      </div>
      {r.track === "WAITING_PROJECT" && <p className="mt-1 text-xs text-muted-foreground">Xem lại {dmy(r.waitUntil)}</p>}
      {r.reclaimNote && <p className="mt-1 text-xs text-amber-400">Ghi chú thu hồi: {r.reclaimNote}</p>}
      <p className="mt-2 text-sm text-ink">{r.lastStep ? `Gần nhất ${dmy(r.lastStep.date)}: ${RESULT_LABEL[r.lastStep.result as keyof typeof RESULT_LABEL] ?? r.lastStep.result}` : "Chưa có bước nào"}{r.nextStep ? ` → ${r.nextStep} (${dmy(r.nextDate)})` : ""}</p>
      <div className="mt-2 flex flex-wrap gap-2 text-sm">
        {!closed && <button className="rounded-lg border border-gray-200/40 px-3 py-1 text-ink" onClick={() => setOpen(open === "step" ? "" : "step")}>Ghi bước</button>}
        <button className="rounded-lg border border-gray-200/40 px-3 py-1 text-ink" onClick={() => setOpen(open === "history" ? "" : "history")}>Lịch sử</button>
        {canManage && <button className="rounded-lg border border-gray-200/40 px-3 py-1 text-ink" onClick={() => setOpen(open === "admin" ? "" : "admin")}>Xử lý</button>}
        {canManage && !closed && <ToKey r={r} />}
        {r.track === "KEY" && r.customerId && <Link className="rounded-lg border border-amber-500 px-3 py-1 text-ink" href={`/khach-trong-diem/${r.customerId}`}>Mở hồ sơ trọng điểm</Link>}
      </div>
      {open === "step" && <StepForm id={r.id} onDone={() => setOpen("")} />}
      {open === "history" && <History id={r.id} />}
      {open === "admin" && <AdminPanel r={r} onDone={() => setOpen("")} />}
    </div>
  );
}

function ToKey({ r }: { r: Row }) {
  const send = useSend(["prospects", "key-accounts"]);
  return (
    <button className="rounded-lg border border-amber-500 px-3 py-1 text-ink disabled:opacity-40" disabled={send.isPending} onClick={() => window.confirm(`Bỏ ${r.companyName} vào túi trọng điểm? Khách sẽ theo dõi riêng ở trang Khách trọng điểm, không ghi thêm bước ở đây.`) && send.mutate({ url: `/api/prospects/${r.id}/action`, method: "POST", data: { type: "TO_KEY", reason: "POTENTIAL" } })}>★ Bỏ vào túi</button>
  );
}

function StepForm({ id, onDone }: { id: string; onDone: () => void }) {
  const send = useSend(["prospects"]);
  const [f, setF] = useState({ stepDate: today(), channel: "CALL", contactName: "", contactRole: "", contactInfo: "", result: "REACHED", note: "", nextStep: "", nextDate: "" });
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  return (
    <div className="mt-3 space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-muted-foreground">Ngày<input type="date" className={fieldClass} value={f.stepDate} onChange={(e) => set("stepDate", e.target.value)} /></label>
        <label className="text-xs text-muted-foreground">Kênh<select className={fieldClass} value={f.channel} onChange={(e) => set("channel", e.target.value)}>{Object.entries(CHANNEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <input className={fieldClass} placeholder="Gặp ai (tên)" value={f.contactName} onChange={(e) => set("contactName", e.target.value)} />
        <input className={fieldClass} placeholder="Chức danh" value={f.contactRole} onChange={(e) => set("contactRole", e.target.value)} />
      </div>
      <input className={fieldClass} placeholder="SĐT / Zalo của người đó" value={f.contactInfo} onChange={(e) => set("contactInfo", e.target.value)} />
      <select className={fieldClass} value={f.result} onChange={(e) => set("result", e.target.value)}>{RESULTS.map((k) => <option key={k} value={k}>{RESULT_LABEL[k]}</option>)}</select>
      <textarea className={fieldClass} placeholder="Nội dung / kết quả" value={f.note} onChange={(e) => set("note", e.target.value)} />
      <div className="grid grid-cols-2 gap-2">
        <input className={fieldClass} placeholder="Bước tiếp theo" value={f.nextStep} onChange={(e) => set("nextStep", e.target.value)} />
        <input type="date" className={fieldClass} value={f.nextDate} onChange={(e) => set("nextDate", e.target.value)} />
      </div>
      <button className={buttonClass} disabled={send.isPending} onClick={() => send.mutate({ url: `/api/prospects/${id}/steps`, method: "POST", data: f }, { onSuccess: onDone })}>Lưu bước</button>
    </div>
  );
}

function History({ id }: { id: string }) {
  const { data } = useQuery({ queryKey: ["prospect-steps", id], queryFn: () => getJson<{ steps: { id: string; stepDate: string; channel: string; contactName: string | null; result: string; note: string | null; nextStep: string | null; nextDate: string | null; kind: string }[] }>(`/api/prospects/${id}/steps`) });
  if (!data) return <p className="mt-2 text-xs text-muted-foreground">Đang tải...</p>;
  if (!data.steps.length) return <p className="mt-2 text-xs text-muted-foreground">Chưa có bước nào.</p>;
  return (
    <ul className="mt-2 space-y-1 text-xs text-ink">
      {data.steps.map((s) => (
        <li key={s.id} className="rounded-lg border border-gray-200/20 p-2">
          <span className="font-semibold">{dmy(s.stepDate)}</span> · {s.kind === "STEP" ? `${CHANNEL[s.channel as keyof typeof CHANNEL] ?? s.channel} · ${RESULT_LABEL[s.result as keyof typeof RESULT_LABEL] ?? s.result}` : s.kind}
          {s.contactName ? ` · ${s.contactName}` : ""}
          {s.note && <p>{s.note}</p>}
          {s.nextStep && <p className="text-muted-foreground">Tiếp: {s.nextStep} ({dmy(s.nextDate)})</p>}
        </li>
      ))}
    </ul>
  );
}

function AdminPanel({ r, onDone }: { r: Row; onDone: () => void }) {
  const send = useSend(["prospects", "key-accounts"]);
  const { data: emp } = useQuery({ queryKey: ["employees"], queryFn: () => getJson<{ users: { id: string; name: string }[] }>("/api/employees") });
  const [note, setNote] = useState("");
  const [days, setDays] = useState(5);
  const [to, setTo] = useState("");
  const [wait, setWait] = useState("");
  const go = (data: unknown, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    send.mutate({ url: `/api/prospects/${r.id}/action`, method: "POST", data }, { onSuccess: onDone });
  };
  const b = "rounded-lg border border-gray-200/40 px-3 py-1 text-sm text-ink disabled:opacity-40";
  return (
    <div className="mt-3 space-y-2">
      <input className={fieldClass} placeholder="Ghi chú / lý do" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <button className={b} disabled={r.extended} onClick={() => go({ type: "EXTEND", days, reason: note }, `Gia hạn ${days} ngày làm việc (chỉ được 1 lần)?`)}>Gia hạn</button>
        <input type="number" min={1} max={30} className={`${fieldClass} !w-20`} value={days} onChange={(e) => setDays(+e.target.value)} />
        {r.track === "RECLAIM_PROPOSED"
          ? <><button className={b} onClick={() => go({ type: "RECLAIM", note }, `Thu hồi ${r.companyName}?`)}>Thu hồi</button><button className={b} onClick={() => go({ type: "RESTORE" })}>Giữ lại</button></>
          : <button className={b} onClick={() => go({ type: "PROPOSE_RECLAIM", note })}>Đề xuất thu hồi</button>}
        <button className={b} onClick={() => go({ type: "LOST", note }, "Đánh dấu dừng (không theo nữa)?")}>Dừng</button>
      </div>
      <div className="flex flex-wrap gap-2">
        <select className={`${fieldClass} !w-auto`} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Giao lại cho...</option>{emp?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
        <button className={b} disabled={!to} onClick={() => go({ type: "REASSIGN", assigneeId: to }, "Giao lại và tính hạn lại từ hôm nay?")}>Giao lại</button>
      </div>
      <div className="flex flex-wrap gap-2">
        <input type="date" className={`${fieldClass} !w-auto`} value={wait} onChange={(e) => setWait(e.target.value)} />
        <button className={b} disabled={!wait} onClick={() => go({ type: "WAIT", waitUntil: wait, note })}>Chờ dự án</button>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-gray-200/20 pt-2">
        <button className={b} onClick={() => go({ type: "TO_CUSTOMER" }, "Nạp khách vào Danh sách khách hàng?")}>Nạp vào Danh sách khách hàng</button>
      </div>
    </div>
  );
}

function Adopt({ pending }: { pending: number }) {
  const send = useSend(["prospects"]);
  if (pending <= 0) return null;
  return (
    <div className="rounded-2xl border border-amber-500/50 p-4 text-sm text-ink">
      <p>Còn {pending} khách trên Google Sheet chưa chuyển sang app. Bấm để nhận, tính hạn từ 25/12/2026.</p>
      <button className={`${buttonClass} mt-2`} disabled={send.isPending} onClick={() => window.confirm("Chuyển khách từ Sheet sang app, từ nay nhập trên app?") && send.mutate({ url: "/api/prospects/adopt", method: "POST", data: { receivedAt: "2026-12-25" } })}>Chuyển sang app</button>
    </div>
  );
}
