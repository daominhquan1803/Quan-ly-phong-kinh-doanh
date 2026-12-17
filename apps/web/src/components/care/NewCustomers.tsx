"use client";

import { Fragment, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LOST_REASONS, STATUS_LABEL, cohortStats, ratioText, type LostReason } from "@/lib/new-customer";
import { EmptyState } from "@/components/ux/states";

interface Row {
  id: string;
  customerName: string;
  employeeId: string;
  employeeName: string;
  contactedAt: string;
  contactName: string | null;
  contactPhone: string | null;
  need: string | null;
  stage: string;
  status: string;
  late: boolean;
  overdue: boolean;
  days: number;
  dueAt: string;
  nextAction: string | null;
  nextActionAt: string | null;
  extendTo: string | null;
  extendReason: string | null;
  directive: string | null;
  directiveDue: string | null;
  directiveDone: string | null;
  lostReason: string | null;
  lostNote: string | null;
  lastNote: { createdAt: string; text: string } | null;
  order: { orderCode: string; orderDate: string; totalValue: number } | null;
}
interface Data {
  rows: Row[];
  employees: { id: string; name: string }[];
}

const FIELD = "w-full rounded-lg border border-gray-200/40 bg-card px-2.5 py-1.5 text-xs text-ink";
const BOX = "rounded-xl border border-gray-200/20 p-3";
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("vi-VN") : "");
const waitingReview = (r: Row) => !r.order && (r.status === "CLOSE_REQUESTED" || !!r.extendTo);
const rank = (r: Row) => (waitingReview(r) ? 0 : r.overdue ? 1 : r.status === "WON" || r.status === "LOST" ? 3 : 2);

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "Không tải được");
  return json;
}

export function NewCustomers({ userId, isBoss }: { userId: string; isBoss: boolean }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["new-customers"], queryFn: () => getJson<Data>("/api/customer-care/new-customers") });
  const [employee, setEmployee] = useState("");
  const [month, setMonth] = useState("");
  const [status, setStatus] = useState("");
  const [openId, setOpenId] = useState("");

  if (isLoading) return <p className="text-sm text-muted-foreground">Đang tải…</p>;
  if (error || !data) return <p className="text-sm text-red-400">{(error as Error)?.message}</p>;

  const monthOf = (r: Row) => r.contactedAt.slice(0, 7);
  const scoped = data.rows.filter((r) => (!employee || r.employeeId === employee) && (!month || monthOf(r) === month));
  const cards: [string, string, number][] = [
    ["OPEN", "Đang mở", scoped.filter((r) => r.status !== "WON" && r.status !== "LOST").length],
    ["OVERDUE", "Quá hạn 60 ngày", scoped.filter((r) => r.overdue).length],
    ["REVIEW", "Chờ duyệt", scoped.filter(waitingReview).length],
    ["WON", "Có đơn", scoped.filter((r) => r.status === "WON").length],
    ["LOST", "Không ra đơn", scoped.filter((r) => r.status === "LOST").length],
  ];
  const match = (r: Row) =>
    !status ||
    (status === "OPEN" ? r.status !== "WON" && r.status !== "LOST" : status === "OVERDUE" ? r.overdue : status === "REVIEW" ? waitingReview(r) : r.status === status);
  const rows = scoped.filter(match).sort((a, b) => rank(a) - rank(b));
  const months = [...new Set(data.rows.map(monthOf))].sort().reverse();
  const stats = (key: (r: Row) => string) =>
    [...new Set(scoped.map(key))].sort().map((k) => [k, cohortStats(scoped.filter((r) => key(r) === k).map((r) => ({ ...r, contactedAt: new Date(r.contactedAt) })))] as const);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {cards.map(([key, label, n]) => (
          <button key={key} type="button" aria-pressed={status === key} onClick={() => setStatus(status === key ? "" : key)} className={`${BOX} text-left ${status === key ? "border-amber-500/60" : ""}`}>
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="text-2xl font-bold text-ink">{n}</div>
          </button>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2 md:w-1/2">
        <select aria-label="Nhân viên" className={FIELD} value={employee} onChange={(e) => setEmployee(e.target.value)}>
          <option value="">Mọi nhân viên</option>
          {data.employees.map((e) => (
            <option key={e.id} value={e.id}>{e.name}</option>
          ))}
        </select>
        <select aria-label="Tháng liên hệ" className={FIELD} value={month} onChange={(e) => setMonth(e.target.value)}>
          <option value="">Mọi tháng liên hệ</option>
          {months.map((m) => (
            <option key={m} value={m}>Tháng {m.slice(5)}/{m.slice(0, 4)}</option>
          ))}
        </select>
      </div>

      <div className={`${BOX} overflow-x-auto`}>
        <table className="min-w-full text-xs">
          <thead className="text-muted-foreground">
            <tr className="text-left">
              {["Khách hàng", "NVKD", "Trạng thái", "Số ngày", "Trao đổi gần nhất", "Việc tiếp theo", "Hạn 60 ngày", "Chỉ đạo chờ phản hồi"].map((h) => (
                <th key={h} className="px-2 py-1.5 font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="text-ink">
            {rows.length === 0 && (
              <tr><td colSpan={8} className="px-2 py-6 text-center"><EmptyState title="Chưa có khách nào" /></td></tr>
            )}
            {rows.map((r) => (
              <Fragment key={r.id}>
                <tr className="border-t border-gray-200/20 align-top">
                  <td className="px-2 py-1.5">
                    <button type="button" aria-expanded={openId === r.id} className="text-left font-semibold underline-offset-2 hover:underline" onClick={() => setOpenId(openId === r.id ? "" : r.id)}>
                      {r.customerName}
                    </button>
                  </td>
                  <td className="px-2 py-1.5">{r.employeeName}</td>
                  <td className="px-2 py-1.5">
                    {STATUS_LABEL[r.status]}
                    {r.late && <span className="text-amber-400"> (muộn)</span>}
                    {r.extendTo && !r.order && <span className="text-amber-400"> · xin gia hạn</span>}
                  </td>
                  <td className="px-2 py-1.5">{r.days}</td>
                  <td className="px-2 py-1.5">{day(r.lastNote?.createdAt ?? null) || "Chưa ghi"}</td>
                  <td className="px-2 py-1.5">{r.nextAction} {r.nextActionAt && <span className="text-muted-foreground">({day(r.nextActionAt)})</span>}</td>
                  <td className={`px-2 py-1.5 ${r.overdue ? "font-semibold text-red-400" : ""}`}>{day(r.dueAt)}</td>
                  <td className="px-2 py-1.5">{r.directive && !r.directiveDone ? `${r.directive} (${day(r.directiveDue)})` : ""}</td>
                </tr>
                {openId === r.id && (
                  <tr><td colSpan={8} className="px-2 pb-3"><Detail row={r} employees={data.employees} isOwner={r.employeeId === userId} isBoss={isBoss} /></td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <StatTable title="Theo tháng liên hệ" rows={stats(monthOf).map(([k, s]) => [`${k.slice(5)}/${k.slice(0, 4)}`, s])} />
        <StatTable title="Theo nhân viên" rows={stats((r) => r.employeeName)} />
      </div>
    </div>
  );
}

function StatTable({ title, rows }: { title: string; rows: (readonly [string, ReturnType<typeof cohortStats>])[] }) {
  return (
    <div className={`${BOX} overflow-x-auto`}>
      <h3 className="mb-2 text-sm font-semibold text-ink">{title}</h3>
      <table className="min-w-full text-xs text-ink">
        <thead className="text-muted-foreground">
          <tr className="text-left">
            {["", "Khách", "Có đơn trong 60 ngày", "Không ra đơn", "Đang mở", "Đơn muộn"].map((h) => (
              <th key={h} className="px-2 py-1 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, s]) => (
            <tr key={k} className="border-t border-gray-200/20">
              <td className="px-2 py-1">{k}{s.provisional && <span className="text-muted-foreground"> (tạm tính)</span>}</td>
              <td className="px-2 py-1">{s.total}</td>
              <td className="px-2 py-1">{ratioText(s.won, s.total)}</td>
              <td className="px-2 py-1">{ratioText(s.lost, s.total)}</td>
              <td className="px-2 py-1">{s.open}</td>
              <td className="px-2 py-1">{s.lateWon}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const ACTION_LABEL = {
  log: "Ghi trao đổi",
  directiveDone: "Phản hồi chỉ đạo",
  requestClose: "Đề nghị đóng",
  requestExtend: "Xin gia hạn",
  review: "Duyệt đề nghị",
  directive: "Giao chỉ đạo",
  reopen: "Mở lại",
  linkOrder: "Gắn đơn",
  reassign: "Chuyển người phụ trách",
} as const;
type Action = keyof typeof ACTION_LABEL;

function Detail({ row, employees, isOwner, isBoss }: { row: Row; employees: Data["employees"]; isOwner: boolean; isBoss: boolean }) {
  const client = useQueryClient();
  const { data } = useQuery({
    queryKey: ["new-customer-notes", row.id],
    queryFn: () => getJson<{ notes: { id: string; text: string; createdAt: string; author: { name: string } }[] }>(`/api/customer-care/new-customers/${row.id}`),
  });
  const open = row.status !== "WON" && row.status !== "LOST";
  const canWork = open && row.status !== "CLOSE_REQUESTED" && (isOwner || isBoss);
  const actions: Action[] = [
    ...(canWork ? (["log", "requestClose", "requestExtend"] as const) : []),
    ...(row.directive && !row.directiveDone && (isOwner || isBoss) ? (["directiveDone"] as const) : []),
    ...(isBoss && waitingReview(row) ? (["review"] as const) : []),
    ...(isBoss && open ? (["directive", "reassign"] as const) : []),
    ...(isBoss && row.status === "LOST" ? (["reopen"] as const) : []),
    ...(isBoss ? (["linkOrder"] as const) : []),
  ];
  const [action, setAction] = useState<Action | "">("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const body: Record<string, unknown> = { action };
    new FormData(e.currentTarget).forEach((v, k) => {
      if (v !== "") body[k] = v;
    });
    if (action === "review") body.approve = submitter?.value === "yes";
    if (action === "linkOrder") body.orderCode = body.orderCode ?? "";
    setBusy(true);
    setMessage("");
    const res = await fetch(`/api/customer-care/new-customers/${row.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
    if (!res.ok) return setMessage((await res.json().catch(() => null))?.error ?? "Không lưu được");
    setAction("");
    await Promise.all([client.invalidateQueries({ queryKey: ["new-customers"] }), client.invalidateQueries({ queryKey: ["new-customer-notes", row.id] })]);
  }

  const input = (name: string, label: string, type = "text", required = true) => (
    <label className="block text-muted-foreground">
      {label}
      {type === "area" ? <textarea name={name} required={required} rows={2} className={FIELD} /> : <input name={name} type={type} required={required} className={FIELD} />}
    </label>
  );

  return (
    <div className={`${BOX} grid gap-4 text-xs md:grid-cols-2`}>
      <div className="space-y-2">
        <p>{row.contactName} · {row.contactPhone}</p>
        <p><span className="text-muted-foreground">Nhu cầu:</span> {row.need}</p>
        <p><span className="text-muted-foreground">Liên hệ ngày:</span> {day(row.contactedAt)}</p>
        {row.order && <p className="text-emerald-400">Đơn đầu {row.order.orderCode} ngày {day(row.order.orderDate)}: {row.order.totalValue.toLocaleString("vi-VN")} đ</p>}
        {row.lostReason && <p><span className="text-muted-foreground">Lý do đóng:</span> {LOST_REASONS[row.lostReason as LostReason]}. {row.lostNote}</p>}
        {row.extendTo && <p><span className="text-muted-foreground">Xin gia hạn đến {day(row.extendTo)}:</span> {row.extendReason}</p>}

        <div className="flex flex-wrap gap-1.5">
          {actions.map((a) => (
            <button key={a} type="button" aria-pressed={action === a} onClick={() => { setAction(action === a ? "" : a); setMessage(""); }} className={`rounded-lg border px-2.5 py-1 ${action === a ? "border-amber-500/60 text-amber-400" : "border-gray-200/40"}`}>
              {ACTION_LABEL[a]}
            </button>
          ))}
        </div>

        {action && (
          <form key={action} onSubmit={submit} className="space-y-2">
            {action === "log" && (
              <>
                {input("text", "Khách phản hồi gì", "area")}
                {input("nextAction", "Việc tiếp theo")}
                {input("nextActionAt", "Hạn làm", "date")}
                <label className="block text-muted-foreground">
                  Trạng thái
                  <select name="stage" className={FIELD} defaultValue={row.stage === "WAITING" ? "WAITING" : "CARING"}>
                    <option value="CARING">{STATUS_LABEL.CARING}</option>
                    <option value="WAITING">{STATUS_LABEL.WAITING}</option>
                  </select>
                </label>
              </>
            )}
            {action === "requestClose" && (
              <>
                <label className="block text-muted-foreground">
                  Lý do không ra đơn
                  <select name="reason" required className={FIELD} defaultValue="">
                    <option value="" disabled>Chọn lý do</option>
                    {Object.entries(LOST_REASONS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </label>
                {input("text", "Giải thích cụ thể", "area")}
              </>
            )}
            {action === "requestExtend" && (<>{input("extendTo", "Hạn mới", "date")}{input("text", "Vì sao cần thêm thời gian", "area")}</>)}
            {action === "directiveDone" && input("text", "Đã làm gì", "area")}
            {action === "directive" && (<>{input("text", "Nội dung chỉ đạo", "area")}{input("due", "Hạn", "date")}</>)}
            {action === "reopen" && input("text", "Lý do mở lại", "area")}
            {action === "linkOrder" && input("orderCode", "Mã đơn (bỏ trống = đơn đang khớp không phải của khách này)", "text", false)}
            {action === "reassign" && (
              <label className="block text-muted-foreground">
                Nhân viên mới
                <select name="employeeId" className={FIELD} defaultValue={row.employeeId}>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>{e.name}</option>
                  ))}
                </select>
              </label>
            )}
            {action === "review" ? (
              <>
                {input("text", "Chỉ đạo (bắt buộc khi không duyệt)", "area", false)}
                {input("due", "Hạn làm (bắt buộc khi không duyệt)", "date", false)}
                <div className="flex gap-2">
                  <button value="yes" disabled={busy} className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white">Duyệt</button>
                  <button value="no" disabled={busy} className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white">Không duyệt</button>
                </div>
              </>
            ) : (
              <button disabled={busy} className="rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white">{busy ? "Đang lưu…" : "Lưu"}</button>
            )}
            {message && <p role="alert" className="text-red-400">{message}</p>}
          </form>
        )}
      </div>

      <div className="max-h-72 space-y-2 overflow-y-auto">
        <h4 className="font-semibold">Nhật ký</h4>
        {data?.notes.length === 0 && <p className="text-muted-foreground">Chưa có trao đổi nào.</p>}
        {data?.notes.map((n) => (
          <div key={n.id} className="border-t border-gray-200/20 pt-1.5">
            <div className="text-muted-foreground">{day(n.createdAt)} · {n.author.name}</div>
            <div className="whitespace-pre-line">{n.text}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
