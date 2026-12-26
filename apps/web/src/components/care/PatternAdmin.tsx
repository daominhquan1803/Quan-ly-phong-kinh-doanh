"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Skeleton } from "@/components/ux/states";
import { formatDateVN } from "@/lib/utils";
import type { PatternReport } from "@/lib/buying-pattern-service";

const LABEL = { REGULAR: "Đều đặn", SEASONAL: "Theo vụ", PROJECT: "Theo dự án" } as const;
type Exempt = PatternReport["exempt"][number];

async function send(url: string, method: string, body: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json()).error ?? "Không lưu được");
}

/** Màn quản trị: yêu cầu đổi kiểu mua chờ duyệt, khách đang miễn chạm, khách bị chốt chặn đi hàng. */
export function PatternAdmin({ canDecide }: { canDecide: boolean }) {
  const queryClient = useQueryClient();
  const { data, error } = useQuery({
    queryKey: ["pattern-report"],
    queryFn: async () => {
      const res = await fetch("/api/customers/pattern-requests");
      if (!res.ok) throw new Error("Không tải được danh sách");
      return (await res.json()) as PatternReport;
    },
  });
  const action = useMutation({
    mutationFn: ({ url, method, body }: { url: string; method: string; body: unknown }) => send(url, method, body),
    onSuccess: () => {
      for (const key of ["pattern-report", "care-overview", "care-plan"]) queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
  const [dates, setDates] = useState<Record<string, string>>({});

  if (error) return <p className="text-sm text-alert">{(error as Error).message}</p>;
  if (!data) return <Skeleton rows={4} />;

  const dateInput = (id: string, label: string) => (
    <input
      type="date"
      aria-label={label}
      value={dates[id] ?? ""}
      onChange={(e) => setDates((d) => ({ ...d, [id]: e.target.value }))}
      className="rounded-lg border border-gray-200/40 bg-transparent px-2 py-1 text-xs text-ink"
    />
  );
  const button = (label: string, onClick: () => void) => (
    <button
      type="button"
      disabled={action.isPending}
      onClick={onClick}
      className="rounded-lg border border-amber-500/50 px-3 py-1 text-xs font-semibold text-amber-400 disabled:opacity-40"
    >
      {label}
    </button>
  );
  const decide = (requestId: string, approve: boolean) =>
    action.mutate({ url: "/api/customers/pattern-requests", method: "POST", body: { requestId, approve, reviewDate: dates[requestId] || undefined } });
  const setPattern = (c: Exempt, buyingPattern: Exempt["pattern"]) =>
    action.mutate({
      url: `/api/customers/${c.customerId}/pattern`,
      method: "PUT",
      body: {
        buyingPattern,
        seasonMonths: c.seasonMonths,
        ...(buyingPattern === "REGULAR" ? {} : { reviewDate: dates[c.customerId] || undefined, reason: c.reason ?? "Quản trị xác nhận" }),
      },
    });

  const customerRow = (c: Exempt) => (
    <li key={c.customerId} className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div className="min-w-0">
        <Link href={`/cham-soc?customer=${c.customerId}`} className="text-sm text-ink hover:underline">{c.customerName}</Link>
        <p className="text-xs text-muted-foreground">
          {LABEL[c.pattern]} · {c.salesName ?? "chưa có NVKD"} · {c.reason ?? "không có lý do"}
          {c.status === "INITIAL" ? " · CẦN XÁC NHẬN" : c.approvedBy ? ` · duyệt: ${c.approvedBy}` : ""}
          {c.reviewDate ? ` · hạn ${formatDateVN(c.reviewDate)}` : ""} · đi hàng {c.deliveryMonths}/3 tháng
        </p>
        {c.gated && <p className="text-xs text-alert">Mua đều nhưng đang gắn theo vụ/dự án — vẫn nằm trong danh sách chạm.</p>}
      </div>
      {canDecide && (
        <div className="flex flex-wrap items-center gap-2">
          {dateInput(c.customerId, `Ngày xem lại mới của ${c.customerName}`)}
          {button(c.status === "INITIAL" ? "Xác nhận" : "Gia hạn", () => setPattern(c, c.pattern))}
          {button("Về đều đặn", () => setPattern(c, "REGULAR"))}
        </div>
      )}
    </li>
  );
  const section = (title: string, count: number, children: React.ReactNode) => (
    <section className="rounded-2xl border border-gray-200/30 p-4">
      <h2 className="text-sm font-semibold text-ink">{title} ({count})</h2>
      {count ? <ul className="mt-2 divide-y divide-white/5">{children}</ul> : <p className="mt-2 text-sm text-muted-foreground">Không có.</p>}
    </section>
  );

  return (
    <div className="space-y-4">
      {action.isError && <p className="text-sm text-alert">{(action.error as Error).message}</p>}
      {section("Yêu cầu chờ duyệt", data.pending.length, data.pending.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0">
            <p className="text-sm text-ink">{p.customerName}</p>
            <p className="text-xs text-muted-foreground">
              {LABEL[p.fromPattern]} → {LABEL[p.toPattern]} · {p.requestedBy ?? "?"} · {p.reason}
              {p.reviewDate ? ` · xin xem lại ${formatDateVN(p.reviewDate)}` : ""}
            </p>
          </div>
          {canDecide && (
            <div className="flex flex-wrap items-center gap-2">
              {dateInput(p.id, `Sửa ngày xem lại của ${p.customerName}`)}
              {button("Duyệt", () => decide(p.id, true))}
              {button("Từ chối", () => decide(p.id, false))}
            </div>
          )}
        </li>
      )))}
      {section(`Bị chốt chặn: đi hàng từ ${data.gateMinMonths}/3 tháng`, data.gated.length, data.gated.map(customerRow))}
      {section("Đang miễn chạm", data.exempt.length, data.exempt.map(customerRow))}
      {data.expired.length > 0 && section("Hết hạn xem lại (đã tính như khách đều đặn)", data.expired.length, data.expired.map(customerRow))}
    </div>
  );
}
