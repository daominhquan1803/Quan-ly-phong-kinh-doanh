"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Skeleton, EmptyState } from "@/components/ux/states";
import { FollowUpButton } from "@/components/quotes/FollowUpButton";
import { cn, formatDateVN } from "@/lib/utils";
import { FLAG_LABEL, STAGE_LABEL, type Flag, type FunnelRow } from "@/lib/weekly-review";

interface Item {
  id: string;
  code: string | null;
  customerName: string;
  product: string | null;
  quantity: string;
  assignee: string;
  statusRaw: string | null;
  stageSince: string | null;
  nextAction: string | null;
  nextActionAt: string | null;
  nextOwner: string | null;
  lastTouchAt: string | null;
  flags: Flag[];
}
interface Data {
  items: Item[];
  months: string[];
  month: string | null;
  funnel: (FunnelRow & { assignee: string })[];
  total: FunnelRow;
  lostReasons: { label: string; count: number }[];
}

const CARD = "rounded-2xl border border-white/10 bg-white/[0.02]";
const SELECT = "rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-xs text-ink";
const TH = "px-3 py-2 text-left font-medium";
const TD = "px-3 py-2 align-top";
const date = (v: string | null) => (v ? formatDateVN(v) : "—");
const rate = (part: number, total: number) => (total ? `${part} (${Math.round((part / total) * 100)}%)` : String(part));

export function WeeklyReview() {
  const [month, setMonth] = useState("");
  const [assignee, setAssignee] = useState("");
  const [flag, setFlag] = useState<Flag | "">("");
  const { data, error, refetch } = useQuery<Data>({
    queryKey: ["weekly-review", month],
    queryFn: async () => {
      const res = await fetch(`/api/weekly-review?month=${month}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Không tải được");
      return res.json();
    },
    placeholderData: keepPreviousData,
  });

  if (error) return <p className="text-sm text-alert">{(error as Error).message}</p>;
  if (!data) return <Skeleton label="Đang tải dữ liệu họp tuần..." rows={6} />;

  const assignees = [...new Set(data.items.map((i) => i.assignee))].sort();
  const mine = data.items.filter((i) => !assignee || i.assignee === assignee);
  const shown = mine.filter((i) => !flag || i.flags.includes(flag));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Lọc theo người phụ trách" value={assignee} onChange={(e) => setAssignee(e.target.value)} className={SELECT}>
          <option value="">Cả phòng</option>
          {assignees.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
        {(Object.keys(FLAG_LABEL) as Flag[]).map((f) => (
          <button
            key={f}
            aria-pressed={flag === f}
            onClick={() => setFlag(flag === f ? "" : f)}
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs",
              flag === f ? "border-amber-500/60 bg-amber-500/20 text-amber-300" : "border-white/10 text-muted2"
            )}
          >
            {FLAG_LABEL[f]} · {mine.filter((i) => i.flags.includes(f)).length}
          </button>
        ))}
      </div>

      <section className={CARD}>
        <h2 className="px-3 pt-3 text-sm font-semibold text-ink">Đơn cần bàn ({shown.length})</h2>
        {shown.length === 0 ? (
          <EmptyState title="Không có đơn kẹt hay quá hẹn." />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead className="border-b border-white/5 text-muted-foreground">
                <tr>
                  <th className={TH}>Khách hàng</th>
                  <th className={TH}>Phụ trách</th>
                  <th className={TH}>Bước · từ ngày</th>
                  <th className={TH}>Việc tiếp theo</th>
                  <th className={TH}>Người làm</th>
                  <th className={TH}>Ngày hẹn</th>
                  <th className={TH}>Cập nhật cuối</th>
                  <th className={TH}>Vấn đề</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {shown.map((i) => (
                  <tr key={i.id}>
                    <td className={cn(TD, "min-w-[18rem] max-w-md font-medium text-ink")}>
                      {i.customerName}
                      {i.product && (
                        <div className="line-clamp-2 font-normal text-amber-200/90" title={i.product}>
                          {i.product}
                        </div>
                      )}
                      <div className="font-mono text-[10px] text-muted2">
                        {i.code}
                        {i.quantity && ` · SL: ${i.quantity}`}
                      </div>
                    </td>
                    <td className={TD}>{i.assignee}</td>
                    <td className={cn(TD, "whitespace-nowrap")}>
                      {STAGE_LABEL[i.statusRaw ?? ""] ?? i.statusRaw}
                      <div className="text-muted2">{date(i.stageSince)}</div>
                    </td>
                    <td className={cn(TD, "min-w-[11rem] max-w-xs")}>
                      <FollowUpButton
                        quoteId={i.id}
                        label={i.flags.includes("LOST_NO_REASON") ? "Chọn lý do thua" : i.nextAction ?? "+ Ghi việc tiếp theo"}
                        onSaved={refetch}
                      />
                    </td>
                    <td className={TD}>{i.nextOwner ?? "—"}</td>
                    <td className={cn(TD, "whitespace-nowrap", i.flags.includes("OVERDUE") && "font-semibold text-alert")}>{date(i.nextActionAt)}</td>
                    <td className={cn(TD, "whitespace-nowrap text-muted2")}>{date(i.lastTouchAt)}</td>
                    <td className={TD}>{i.flags.map((f) => FLAG_LABEL[f]).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={CARD}>
        <div className="flex items-center justify-between gap-2 px-3 pt-3">
          <h2 className="text-sm font-semibold text-ink">Tỉ lệ chuyển bước</h2>
          <select aria-label="Tháng yêu cầu báo giá" value={data.month ?? ""} onChange={(e) => setMonth(e.target.value)} className={SELECT}>
            {data.months.map((m) => (
              <option key={m} value={m}>
                Tháng {m.slice(5)}/{m.slice(0, 4)}
              </option>
            ))}
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="border-b border-white/5 text-muted-foreground">
              <tr>
                <th className={TH}>Phụ trách</th>
                <th className={TH}>Yêu cầu</th>
                <th className={TH}>Có giá L1</th>
                <th className={TH}>L2 / L3</th>
                <th className={TH}>Chốt PO</th>
                <th className={TH}>Thua</th>
                <th className={TH}>Còn mở</th>
                <th className={TH}>Ngày ra giá L1 (TB)</th>
                <th className={TH}>Ngày chốt sau L1 (TB)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {[...data.funnel, { assignee: "Cả phòng", ...data.total }].map((f) => (
                <tr key={f.assignee} className="last:font-semibold">
                  <td className={cn(TD, "text-ink")}>{f.assignee}</td>
                  <td className={TD}>{f.total}</td>
                  <td className={TD}>{rate(f.quoted, f.total)}</td>
                  <td className={TD}>
                    {f.round2} / {f.round3}
                  </td>
                  <td className={TD}>{rate(f.won, f.total)}</td>
                  <td className={TD}>{rate(f.lost, f.total)}</td>
                  <td className={TD}>{f.open}</td>
                  <td className={TD}>{f.daysToQuote ?? "—"}</td>
                  <td className={TD}>{f.daysToWin ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-3 py-3 text-xs text-muted2">
          Thua vì: {data.lostReasons.length ? data.lostReasons.map((r) => `${r.label} ${r.count}`).join(" · ") : "chưa có đơn thua"}
        </p>
      </section>
    </div>
  );
}
