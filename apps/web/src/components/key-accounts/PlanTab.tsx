"use client";
import { useQuery } from "@tanstack/react-query";
import { formatCurrencyVND, formatDateVN } from "@/lib/utils";
import { promptDialog } from "@/components/ux/confirm";
import { GOAL_STATUS_LABEL, GOAL_TYPES, GOAL_TYPE_LABEL, type GoalType } from "@/lib/key-account";
import { getJson, useSend } from "./api";
import { SimpleForm } from "./SimpleForm";
import type { Info } from "./KeyProfile";

type Goal = { id: string; year: number; quarter: number; type: GoalType; target: number; deadline: string; basis: string; status: keyof typeof GOAL_STATUS_LABEL; result: string | null; progress: { actual: number | null; lastYear: number | null; achieved: boolean | null } };
export type Action = { id: string; content: string; dueDate: string; status: "OPEN" | "DONE"; result: string | null; assignee: { name: string }; dueHistory: { from: string; reason: string }[] };

/** Việc đang mở, hạn trước hôm nay. */
export const isOverdue = (a: Action) => a.status === "OPEN" && Date.parse(a.dueDate) < new Date().setHours(0, 0, 0, 0);

export function PlanTab({ id, info }: { id: string; info: Info }) {
  const base = `/api/key-accounts/${id}`;
  const send = useSend(["key-goals", "key-actions", "key-accounts"]);
  const goals = useQuery({ queryKey: ["key-goals", id], queryFn: () => getJson<{ goals: Goal[]; historyReady: boolean }>(`${base}/goals`) });
  const actions = useQuery({ queryKey: ["key-actions", id], queryFn: () => getJson<{ actions: Action[] }>(`${base}/actions`) });
  const patch = (path: string, data: object) => send.mutate({ url: `${base}/${path}`, method: "PATCH", data });

  async function closeAction(a: Action) {
    const result = await promptDialog(a.content, "Kết quả", { okLabel: "Đóng việc" });
    if (result?.trim()) patch("actions", { id: a.id, close: true, result });
  }
  async function moveDue(a: Action) {
    const dueDate = await promptDialog(a.content, "Hạn mới (năm-tháng-ngày, ví dụ 2026-12-20)", { okLabel: "Tiếp" });
    if (!dueDate) return;
    const reason = await promptDialog(a.content, "Lý do đổi hạn", { okLabel: "Đổi hạn" });
    if (reason?.trim()) patch("actions", { id: a.id, dueDate: dueDate.trim(), reason });
  }
  async function noteResult(g: Goal) {
    const result = await promptDialog(GOAL_TYPE_LABEL[g.type], "Kết quả", { okLabel: "Lưu" });
    if (result != null) patch("goals", { id: g.id, result });
  }

  const money = (g: Goal, n: number) => (g.type === "REVENUE" ? formatCurrencyVND(n) : String(n));
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="font-semibold text-ink">Mục tiêu quý</h2>
        {goals.data && !goals.data.historyReady && <p className="text-sm text-amber-400">Chưa đủ lịch sử mua, số thực đạt có thể thiếu.</p>}
        {goals.data?.goals.map((g) => (
          <div key={g.id} className="rounded-xl border border-gray-200/30 p-3 text-sm text-ink">
            <p className="font-semibold">Q{g.quarter}/{g.year} · {GOAL_TYPE_LABEL[g.type]}: {money(g, g.target)} <span className="text-xs text-muted-foreground">({GOAL_STATUS_LABEL[g.status]})</span></p>
            <p>
              {g.progress.actual == null ? "NVKD tự đánh giá" : `Thực đạt ${money(g, g.progress.actual)}`}
              {g.progress.lastYear != null && ` · cùng kỳ ${formatCurrencyVND(g.progress.lastYear)}`}
              {g.progress.achieved && <span className="text-success-600"> · Đạt</span>}
            </p>
            <p className="text-muted-foreground">Hạn {formatDateVN(g.deadline)} · Căn cứ: {g.basis}</p>
            {g.result && <p>Kết quả: {g.result}</p>}
            <p className="mt-1 flex gap-4 text-xs text-amber-400">
              {info.canManage && g.status === "PROPOSED" && <><button onClick={() => patch("goals", { id: g.id, decision: "APPROVED" })}>Duyệt</button><button onClick={() => patch("goals", { id: g.id, decision: "REJECTED" })}>Không duyệt</button></>}
              {info.canEdit && <button onClick={() => noteResult(g)}>Ghi kết quả</button>}
            </p>
          </div>
        ))}
        {info.canEdit && (
          <details><summary className="cursor-pointer text-sm text-amber-400">Đề xuất mục tiêu</summary>
            <SimpleForm submit="Gửi đề xuất" pending={send.isPending} fields={[
              { name: "year", label: "Năm", type: "number" }, { name: "quarter", label: "Quý (1-4)", type: "number" },
              { name: "type", label: "Loại", type: "select", options: GOAL_TYPES.map((t) => [t, GOAL_TYPE_LABEL[t]]) },
              { name: "target", label: "Chỉ tiêu (PO đầu: nhập 1)", type: "number" }, { name: "deadline", label: "Hạn", type: "date" }, { name: "basis", label: "Căn cứ", type: "textarea" },
            ]} onSubmit={(v) => send.mutateAsync({ url: `${base}/goals`, method: "POST", data: v })} />
          </details>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold text-ink">Việc cần làm</h2>
        {actions.data && !actions.data.actions.some((a) => a.status === "OPEN") && <p className="text-sm text-alert">Không có việc đang mở — phải có ít nhất 1.</p>}
        {actions.data?.actions.map((a) => (
          <div key={a.id} className={`rounded-xl border p-3 text-sm text-ink ${isOverdue(a) ? "border-alert bg-alert/10" : "border-gray-200/30"} ${a.status === "DONE" ? "opacity-60" : ""}`}>
            <p>{a.content}</p>
            <p className="text-muted-foreground">{a.assignee.name} · hạn {formatDateVN(a.dueDate)}{isOverdue(a) && <span className="font-semibold text-alert"> · Quá hạn</span>}{a.dueHistory.length > 0 && ` · đã đổi hạn ${a.dueHistory.length} lần (hạn đầu ${formatDateVN(a.dueHistory[0].from)})`}</p>
            {a.result && <p>Kết quả: {a.result}</p>}
            {info.canEdit && a.status === "OPEN" && <p className="mt-1 flex gap-4 text-xs text-amber-400"><button onClick={() => closeAction(a)}>Đóng việc</button><button onClick={() => moveDue(a)}>Đổi hạn</button></p>}
          </div>
        ))}
        {info.canEdit && (
          <SimpleForm submit="Thêm việc" pending={send.isPending} fields={[
            { name: "content", label: "Nội dung", type: "textarea" },
            { name: "assigneeId", label: "Người làm", type: "select", options: info.users.map((u) => [u.id, u.name]) },
            { name: "dueDate", label: "Hạn", type: "date" },
            { name: "goalId", label: "Thuộc mục tiêu (nếu có)", type: "select", options: (goals.data?.goals ?? []).map((g) => [g.id, `Q${g.quarter}/${g.year} ${GOAL_TYPE_LABEL[g.type]}`]) },
          ]} onSubmit={(v) => send.mutateAsync({ url: `${base}/actions`, method: "POST", data: v })} />
        )}
      </section>
    </div>
  );
}
