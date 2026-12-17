"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { formatCurrencyVND, formatDateVN } from "@/lib/utils";
import { normalizeVN } from "@/lib/text-normalize";
import { GOAL_TYPE_LABEL, KEY_REASONS, REASON_LABEL, type GoalType } from "@/lib/key-account";
import type { keyRows } from "@/lib/key-account-query";
import { getJson, useSend } from "./api";
import { fieldClass } from "./ui";
import { EmptyState } from "@/components/ux/states";

type Row = Awaited<ReturnType<typeof keyRows>>[number];

const LIGHT = {
  RED: { label: "Cần xử lý", text: "text-alert", card: "key-blink-red" },
  YELLOW: { label: "Chú ý", text: "text-amber-400", card: "key-blink-yellow" },
  GREEN: { label: "Ổn", text: "text-emerald-400", card: "border-emerald-500/50" },
} as const;

export function KeyAccountList() {
  const { data, error } = useQuery({ queryKey: ["key-accounts"], queryFn: () => getJson<{ rows: Row[]; canManage: boolean }>("/api/key-accounts") });
  if (error) return <p className="text-sm text-alert">{(error as Error).message}</p>;
  if (!data) return <p className="text-sm text-muted-foreground">Đang tải...</p>;
  return (
    <div className="space-y-3">
      {data.canManage && <AddKey />}
      {data.rows.length === 0 && <EmptyState title="Chưa có khách trọng điểm" />}
      {data.rows.length > 0 && (
        <p className="text-sm text-ink">
          {(["RED", "YELLOW", "GREEN"] as const).map((l) => <span key={l} className={`mr-4 ${LIGHT[l].text}`}>● {LIGHT[l].label}: {data.rows.filter((r) => r.light === l).length}</span>)}
        </p>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {data.rows.map((r) => (
          <Link key={r.customerId} href={`/khach-trong-diem/${r.customerId}`} className={`block rounded-2xl border-2 p-4 hover:bg-white/5 ${LIGHT[r.light].card}`}>
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold text-ink">{r.customerName}</p>
              <span className="shrink-0 text-xs text-muted-foreground">{r.selling ? "Đang bán" : "Đang tiếp cận"}</span>
            </div>
            <p className="text-xs text-muted-foreground">{r.salesEmployee ?? "Chưa gán NVKD"} · {REASON_LABEL[r.reason as keyof typeof REASON_LABEL]}</p>
            <p className="mt-2 text-sm text-ink">Liên hệ cuối {formatDateVN(r.lastContactAt)} (chu kỳ {r.contactCycle} ngày) · Gặp cuối {formatDateVN(r.lastMeetAt)}</p>
            <p className="text-sm text-ink">{r.openActions} việc mở · {r.openIssues} vấn đề</p>
            <div className="mt-2 space-y-0.5 text-sm font-semibold">
              {r.red.map((x) => <p key={x} className="text-alert">● {x}</p>)}
              {r.yellow.map((x) => <p key={x} className="text-amber-400">● {x}</p>)}
              {r.light === "GREEN" && <p className="text-emerald-400">● Chăm sóc đúng hạn</p>}
            </div>
            {r.goals.map((g, i) => (
              <p key={i} className="text-xs text-muted-foreground">
                {GOAL_TYPE_LABEL[g.type as GoalType]}: {g.type === "REVENUE" ? `${formatCurrencyVND(g.progress.actual ?? 0)} / ${formatCurrencyVND(g.target)}` : g.progress.achieved ? "đạt" : "chưa đạt"}
              </p>
            ))}
          </Link>
        ))}
      </div>
    </div>
  );
}

function AddKey() {
  const [q, setQ] = useState("");
  const [reason, setReason] = useState<string>("REVENUE");
  const send = useSend(["key-accounts"]);
  const { data } = useQuery({
    queryKey: ["customer-options"],
    queryFn: () => getJson<{ customers: { id: string; customerCode: string; customerName: string }[] }>("/api/customers/options"),
    enabled: q.length >= 2,
  });
  const k = normalizeVN(q);
  const matches = q.length < 2 ? [] : (data?.customers ?? []).filter((c) => normalizeVN(`${c.customerName} ${c.customerCode}`).includes(k)).slice(0, 6);
  return (
    <div className="rounded-2xl border border-gray-200/30 p-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <input className={fieldClass} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Đưa khách vào nhóm: gõ tên hoặc mã" />
        <select className={fieldClass} value={reason} onChange={(e) => setReason(e.target.value)}>
          {KEY_REASONS.map((r) => <option key={r} value={r}>{REASON_LABEL[r]}</option>)}
        </select>
      </div>
      {matches.map((c) => (
        <button key={c.id} className="block w-full py-2 text-left text-sm text-ink hover:bg-white/5"
          onClick={() => { send.mutate({ url: "/api/key-accounts", method: "POST", data: { customerId: c.id, reason } }); setQ(""); }}>
          + {c.customerName} <span className="text-muted-foreground">({c.customerCode})</span>
        </button>
      ))}
      <p className="mt-1 text-xs text-muted-foreground">Khách chưa có trong danh sách: tạo ở trang Khách hàng với mã tạm.</p>
    </div>
  );
}
