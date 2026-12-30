"use client";

import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { EmptyState, Skeleton } from "@/components/ux/states";
import { cn } from "@/lib/utils";
import {
  PRIORITY_LABEL,
  STATUS_LABEL,
  TYPE_LABEL,
  isOverdue,
  percent,
  vnDay,
  type TaskPriority,
  type TaskStatus,
  type TaskType,
} from "@/lib/tasks";
import { BTN, BTN_MAIN, INPUT, TaskDetail, api, fmtTime } from "./TaskDetail";

interface Task {
  id: string;
  title: string;
  type: TaskType;
  priority: TaskPriority;
  source: "MANAGER" | "SALLY";
  status: TaskStatus;
  assignee: { id: string; name: string };
  customer: { name: string } | null;
  dueAt: string;
  submittedAt: string | null;
  returnNote: string | null;
}
interface Meta {
  staff: { id: string; name: string; zalo: boolean }[];
  customers: { id: string; name: string }[];
}
interface Person {
  id: string;
  name: string;
  assigned: number;
  onTime: number;
  late: number;
  returned: number;
  openOverdue: number;
  onTimeBase: number;
  submittedTasks: number;
}

const CARD = "rounded-2xl border border-white/10 bg-white/[0.02]";
const SELECT = "rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-xs text-ink";
const DAY_MS = 86_400_000;

type Tab = "mine" | "review" | "all" | "stats";

/** Quá hạn lên đầu, rồi bị trả lại, rồi sắp đến hạn, rồi còn lại theo hạn; việc đã xong xuống cuối. */
function rank(t: Task): number {
  if (isOverdue(t)) return 0;
  if (t.status === "RETURNED") return 1;
  if (t.status === "APPROVED" || t.status === "CANCELLED") return 4;
  if (t.status !== "SUBMITTED" && new Date(t.dueAt).getTime() - Date.now() < DAY_MS) return 2;
  return 3;
}

function TaskRow({ t, showPerson, onOpen }: { t: Task; showPerson: boolean; onOpen: () => void }) {
  const late = isOverdue(t);
  const soon = !late && rank(t) === 2;
  const waiting = t.status === "SUBMITTED" && !!t.submittedAt && Date.now() - new Date(t.submittedAt).getTime() > DAY_MS;
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-white/5">
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-ink">
            {t.priority !== "NORMAL" && <span className="mr-1 text-amber-400">[{PRIORITY_LABEL[t.priority]}]</span>}
            {t.title}
          </span>
          <span className="block text-xs text-muted2">
            {showPerson && `${t.assignee.name} · `}
            {TYPE_LABEL[t.type]}
            {t.customer && ` · ${t.customer.name}`}
            {t.source === "SALLY" && " · Sally"}
          </span>
          {t.returnNote && <span className="block text-xs text-alert">Trả lại: {t.returnNote}</span>}
        </span>
        <span className="text-right text-xs">
          <span className={cn("block font-semibold", late || waiting ? "text-alert" : soon ? "text-amber-400" : "text-muted2")}>
            {late ? "Quá hạn" : waiting ? "Chờ duyệt > 24h" : soon ? "Sắp đến hạn" : STATUS_LABEL[t.status]}
          </span>
          <span className="block text-muted2">{fmtTime(t.dueAt)}</span>
        </span>
      </button>
    </li>
  );
}

function CreateForm({ meta, onDone }: { meta: Meta; onDone: () => void }) {
  const [f, setF] = useState({ title: "", assigneeId: "", type: "CARE", priority: "NORMAL", dueAt: `${vnDay(new Date(Date.now() + DAY_MS))}T17:00`, criteria: "", description: "", customer: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const person = meta.staff.find((s) => s.id === f.assigneeId);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const customer = meta.customers.find((c) => c.name === f.customer.trim());
    if (f.customer.trim() && !customer) return setError("Chọn khách trong danh sách, hoặc để trống");
    setBusy(true);
    try {
      const { customer: _name, ...rest } = f;
      await api("/api/tasks", { method: "POST", body: JSON.stringify({ ...rest, customerId: customer?.id ?? null, dueAt: new Date(f.dueAt).toISOString() }) });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className={cn(CARD, "grid gap-2 p-3 md:grid-cols-2")}>
      <input required aria-label="Tiêu đề" value={f.title} onChange={set("title")} placeholder="Tiêu đề việc" className={cn(INPUT, "md:col-span-2")} />
      <select required aria-label="Người làm" value={f.assigneeId} onChange={set("assigneeId")} className={INPUT}>
        <option value="">Chọn người làm</option>
        {meta.staff.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <input required type="datetime-local" aria-label="Hạn hoàn thành" value={f.dueAt} onChange={set("dueAt")} className={INPUT} />
      <select aria-label="Loại việc" value={f.type} onChange={set("type")} className={INPUT}>
        {Object.entries(TYPE_LABEL).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <select aria-label="Mức ưu tiên" value={f.priority} onChange={set("priority")} className={INPUT}>
        {Object.entries(PRIORITY_LABEL).map(([k, v]) => (
          <option key={k} value={k}>
            Ưu tiên: {v}
          </option>
        ))}
      </select>
      <input list="task-customers" aria-label="Khách hàng liên quan" value={f.customer} onChange={set("customer")} placeholder="Khách hàng (không bắt buộc)" className={cn(INPUT, "md:col-span-2")} />
      <datalist id="task-customers">
        {meta.customers.map((c) => (
          <option key={c.id} value={c.name} />
        ))}
      </datalist>
      <textarea required aria-label="Tiêu chí hoàn thành" rows={2} value={f.criteria} onChange={set("criteria")} placeholder="Tiêu chí hoàn thành / kết quả mong đợi" className={cn(INPUT, "md:col-span-2")} />
      <textarea aria-label="Mô tả" rows={2} value={f.description} onChange={set("description")} placeholder="Mô tả thêm" className={cn(INPUT, "md:col-span-2")} />
      {person && !person.zalo && <p className="text-xs text-amber-400 md:col-span-2">{person.name} chưa liên kết Zalo: chỉ thấy thông báo trong app.</p>}
      {error && <p role="alert" className="text-xs text-alert md:col-span-2">{error}</p>}
      <div className="md:col-span-2">
        <button type="submit" disabled={busy} className={BTN_MAIN}>
          Giao việc
        </button>
      </div>
    </form>
  );
}

function Stats({ onPick }: { onPick: (person: string, period: string, date: string, type: string) => void }) {
  const [period, setPeriod] = useState("week");
  const [date, setDate] = useState(vnDay());
  const [type, setType] = useState("");
  const { data, error } = useQuery({
    queryKey: ["tasks", "stats", period, date, type],
    queryFn: () => api<{ people: Person[] }>(`/api/tasks/stats?period=${period}&date=${date}&type=${type}`),
    placeholderData: keepPreviousData,
  });
  const sum = (k: keyof Person) => (data?.people ?? []).reduce((n, p) => n + (p[k] as number), 0);
  const pct = (a: number, b: number) => (percent(a, b) === null ? "—" : `${percent(a, b)}%`);
  const kpis = [
    { label: "Xong đúng hạn", value: pct(sum("onTime"), sum("onTimeBase")) },
    { label: "Quá hạn đang mở", value: String(sum("openOverdue")) },
    { label: "Bị trả lại", value: pct(sum("returned"), sum("submittedTasks")) },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <select aria-label="Kỳ" value={period} onChange={(e) => setPeriod(e.target.value)} className={SELECT}>
          <option value="week">Theo tuần</option>
          <option value="month">Theo tháng</option>
        </select>
        <input type="date" aria-label="Ngày trong kỳ" value={date} onChange={(e) => setDate(e.target.value)} className={SELECT} />
        <select aria-label="Loại việc" value={type} onChange={(e) => setType(e.target.value)} className={SELECT}>
          <option value="">Mọi loại việc</option>
          {Object.entries(TYPE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      {error && <p className="text-sm text-alert">{(error as Error).message}</p>}
      <div className="grid grid-cols-3 gap-2">
        {kpis.map((k) => (
          <div key={k.label} className={cn(CARD, "p-3")}>
            <p className="text-xs text-muted2">{k.label}</p>
            <p className="text-xl font-bold text-ink tabular-nums">{k.value}</p>
          </div>
        ))}
      </div>
      <div className={cn(CARD, "overflow-x-auto")}>
        <table className="w-full min-w-[520px] text-sm">
          <thead className="text-xs text-muted2">
            <tr>
              {["Người làm", "Được giao", "Xong đúng hạn", "Trễ", "Trả lại", "Đang quá hạn"].map((h) => (
                <th key={h} className="px-3 py-2 text-left font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular-nums text-ink">
            {data?.people.map((p) => (
              <tr key={p.id} className="border-t border-white/10">
                <td className="px-3 py-2">
                  <button type="button" className="underline" onClick={() => onPick(p.id, period, date, type)}>
                    {p.name}
                  </button>
                </td>
                <td className="px-3 py-2">{p.assigned}</td>
                <td className="px-3 py-2">{p.onTime}</td>
                <td className="px-3 py-2">{p.late}</td>
                <td className="px-3 py-2">{p.returned}</td>
                <td className={cn("px-3 py-2", p.openOverdue > 0 && "font-semibold text-alert")}>{p.openOverdue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted2">Kỳ tính theo hạn của việc, không tính việc đã hủy. “Quá hạn đang mở” tính tại thời điểm xem.</p>
    </div>
  );
}

export function TaskBoard({ manager, viewAll, openId }: { manager: boolean; viewAll: boolean; openId: string | null }) {
  const client = useQueryClient();
  const [tab, setTab] = useState<Tab>(manager ? "review" : viewAll ? "all" : "mine");
  const [open, setOpen] = useState(openId);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState({ person: "", status: "", type: "", period: "", date: vnDay() });

  const params =
    tab === "mine"
      ? "scope=mine"
      : tab === "review"
        ? "scope=all&status=SUBMITTED"
        : `scope=all&${new URLSearchParams(Object.entries(filter).filter(([, v]) => v)).toString()}`;
  const { data, error } = useQuery({
    queryKey: ["tasks", "list", params],
    queryFn: () => api<{ tasks: Task[] }>(`/api/tasks?${params}`),
    enabled: tab !== "stats",
    refetchInterval: 60_000,
  });
  const meta = useQuery({ queryKey: ["tasks", "meta"], queryFn: () => api<Meta>("/api/tasks?meta=1"), enabled: viewAll });

  const tasks = [...(data?.tasks ?? [])].sort((a, b) =>
    tab === "mine"
      ? rank(a) - rank(b) || a.dueAt.localeCompare(b.dueAt)
      : tab === "review"
        ? (a.submittedAt ?? "").localeCompare(b.submittedAt ?? "")
        : b.dueAt.localeCompare(a.dueAt)
  );
  const tabs: [Tab, string][] = viewAll
    ? [["review", "Chờ duyệt"], ["all", "Tất cả việc"], ["stats", "Tổng hợp"]]
    : [["mine", "Việc của tôi"]];
  const late = tasks.filter((t) => isOverdue(t)).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {tabs.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={cn(BTN, tab === k && "border-amber-500/60 bg-amber-500/20 text-amber-300")}>
            {label}
          </button>
        ))}
        {manager && (
          <button type="button" aria-expanded={creating} onClick={() => setCreating(!creating)} className={cn(BTN_MAIN, "ml-auto")}>
            {creating ? "Đóng" : "Giao việc mới"}
          </button>
        )}
      </div>

      {creating && meta.data && (
        <CreateForm
          meta={meta.data}
          onDone={() => {
            setCreating(false);
            void client.invalidateQueries({ queryKey: ["tasks"] });
          }}
        />
      )}

      {tab === "all" && (
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["person", "Mọi người", (meta.data?.staff ?? []).map((s) => [s.id, s.name])],
              ["status", "Mọi trạng thái", Object.entries(STATUS_LABEL)],
              ["type", "Mọi loại", Object.entries(TYPE_LABEL)],
              ["period", "Mọi thời gian", [["week", "Theo tuần"], ["month", "Theo tháng"]]],
            ] as [keyof typeof filter, string, string[][]][]
          ).map(([key, all, options]) => (
            <select key={key} aria-label={all} value={filter[key]} onChange={(e) => setFilter({ ...filter, [key]: e.target.value })} className={SELECT}>
              <option value="">{all}</option>
              {options.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          ))}
          {filter.period && <input type="date" aria-label="Ngày trong kỳ" value={filter.date} onChange={(e) => setFilter({ ...filter, date: e.target.value })} className={SELECT} />}
        </div>
      )}

      {tab === "stats" ? (
        <Stats
          onPick={(person, period, date, type) => {
            setFilter({ person, period, date, type, status: "" });
            setTab("all");
          }}
        />
      ) : error ? (
        <p className="text-sm text-alert">{(error as Error).message}</p>
      ) : !data ? (
        <Skeleton label="Đang tải việc..." rows={5} />
      ) : tasks.length === 0 ? (
        <div className={CARD}>
          <EmptyState title={tab === "review" ? "Không có việc chờ duyệt." : "Chưa có việc nào."} />
        </div>
      ) : (
        <>
          {late > 0 && <p className="text-xs font-semibold text-alert">{late} việc quá hạn</p>}
          <ul className={cn(CARD, "divide-y divide-white/10 overflow-hidden")}>
            {tasks.map((t) => (
              <TaskRow key={t.id} t={t} showPerson={tab !== "mine"} onOpen={() => setOpen(t.id)} />
            ))}
          </ul>
        </>
      )}

      {open && <TaskDetail id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
