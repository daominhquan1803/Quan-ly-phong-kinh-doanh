"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "@/components/ux/toast";
import { Skeleton } from "@/components/ux/states";
import { WARNING_KINDS, type WarningCard } from "@/lib/warnings-shared";

export interface WarningsData {
  cards: WarningCard[];
  ok: string[];
  canSend: boolean;
}

const kindOf = (key: string) => WARNING_KINDS.find((k) => k.key === key)!;
const BUTTON = "flex-1 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-ink disabled:opacity-50";

export function WarningsTab({ data, error }: { data?: WarningsData; error: boolean }) {
  if (error) return <p role="alert" className="text-sm text-alert">Không tải được cảnh báo. Tải lại trang để thử lại.</p>;
  if (!data) return <Skeleton />;

  const totals = WARNING_KINDS.map((k) => ({
    ...k,
    count: data.cards.reduce((s, c) => s + (c.groups.find((g) => g.kind === k.key)?.items.length ?? 0), 0),
  }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
        {totals.map((t) => (
          <div key={t.key} className="rounded-xl border border-border p-3">
            <p className="text-xs text-muted-foreground">{t.label}</p>
            <p className={`text-xl font-semibold ${t.urgent && t.count ? "text-alert" : "text-ink"}`}>{t.count}</p>
          </div>
        ))}
      </div>
      <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
        {data.cards.map((c) => (
          <EmployeeCard key={c.userId ?? "none"} card={c} canSend={data.canSend} />
        ))}
      </div>
      {data.cards.length === 0 && <p className="text-sm text-muted-foreground">Không có cảnh báo nào.</p>}
      {data.ok.length > 0 && data.cards.length > 0 && (
        <p className="text-sm text-muted-foreground">Không có cảnh báo: {data.ok.join(", ")}</p>
      )}
    </div>
  );
}

function EmployeeCard({ card, canSend }: { card: WarningCard; canSend: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const [preview, setPreview] = useState(false);
  const [sending, setSending] = useState(false);

  async function send() {
    setSending(true);
    try {
      const res = await fetch("/api/dashboard/warnings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: card.userId }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error ?? "Không gửi được tin nhắc");
      toast(`Đã gửi tin nhắc cho ${card.name}`);
      setPreview(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Không gửi được tin nhắc", "error");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className={`rounded-xl border p-3 ${card.urgent ? "border-alert/50" : "border-border"}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">{card.name}</h2>
        <span className={`rounded-full border px-2 py-0.5 text-xs ${card.urgent ? "border-alert/50 text-alert" : "border-border text-muted-foreground"}`}>
          {card.total} việc{card.urgent ? `, ${card.urgent} gấp` : ""}
        </span>
      </div>
      {card.groups.map((g) => (
        <div key={g.kind} className="border-t border-border py-2">
          <p className={`flex justify-between text-xs font-medium ${kindOf(g.kind).urgent ? "text-alert" : "text-amber-500"}`}>
            <span>{kindOf(g.kind).label}</span>
            <span>{g.items.length}</span>
          </p>
          <ul className="mt-1 space-y-1">
            {(showAll ? g.items : g.items.slice(0, 1)).map((i, n) => (
              <li key={n}>
                <Link href={i.href} className="text-xs text-muted-foreground hover:text-ink hover:underline">{i.text}</Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div className="flex gap-2 pt-1">
        {card.total > card.groups.length && (
          <button type="button" className={BUTTON} aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
            {showAll ? "Thu gọn" : "Xem tất cả"}
          </button>
        )}
        {canSend && card.userId && (
          <button type="button" className={BUTTON} disabled={!card.zaloLinked} aria-expanded={preview} onClick={() => setPreview(!preview)}>
            {card.zaloLinked ? "Nhắc qua Zalo" : "Chưa liên kết Zalo"}
          </button>
        )}
      </div>
      {preview && (
        <div className="mt-2 space-y-2 rounded-lg border border-border p-2">
          <p className="whitespace-pre-wrap text-xs text-ink">{card.message}</p>
          <div className="flex gap-2">
            <button type="button" className={BUTTON} disabled={sending} onClick={send}>{sending ? "Đang gửi..." : "Gửi"}</button>
            <button type="button" className={BUTTON} onClick={() => setPreview(false)}>Huỷ</button>
          </div>
        </div>
      )}
    </section>
  );
}
