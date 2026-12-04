"use client";
import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatCurrencyVND, formatDateVN } from "@/lib/utils";
import { CHART_GRID_STROKE, CHART_TICK, CHART_TOOLTIP_STYLE } from "@/components/dashboard/chart-theme";
import { getJson, useSend } from "./api";
import type { Info } from "./KeyProfile";

type Data = {
  ready: boolean; months: string[]; monthlyValue: { month: string; value: number }[];
  items: { key: string; name: string; unit: string | null; value12: number; lastOrderAt: string; monthly: Record<string, number>; codes: { code: string | null; quantity: number; lastOrderAt: string }[] }[];
  unmatched: { accountName: string; accountCode: string | null; lines: number; value: number }[];
  aliases: { accountKey: string; accountName: string; accountCode: string | null }[];
};

export function PurchasesTab({ id, info }: { id: string; info: Info }) {
  const url = `/api/key-accounts/${id}/purchases`;
  const [open, setOpen] = useState<string | null>(null);
  const send = useSend(["key-purchases", "key-goals", "key-accounts", "key-info"]);
  const { data } = useQuery({ queryKey: ["key-purchases", id], queryFn: () => getJson<Data>(url) });
  if (!data) return <p className="text-sm text-muted-foreground">Đang tải...</p>;
  // 3 tháng đã trọn gần nhất và 3 tháng trước đó (bỏ tháng hiện tại)
  const recent = data.months.slice(-4, -1);
  const prior = data.months.slice(-7, -4);
  const sum = (m: Record<string, number>, ks: string[]) => ks.reduce((s, k) => s + (m[k] ?? 0), 0);
  const qty = (n: number) => n.toLocaleString("vi-VN");
  return (
    <div className="space-y-4">
      {!data.ready && <p className="text-sm text-amber-400">Chưa đủ lịch sử: lần nạp từ AMIS gần nhất chưa thành công.</p>}
      <p className="text-sm font-semibold text-ink">Giá trị đặt (gồm VAT), 24 tháng</p>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data.monthlyValue}>
            <CartesianGrid stroke={CHART_GRID_STROKE} vertical={false} />
            <XAxis dataKey="month" tick={CHART_TICK} />
            <YAxis tick={CHART_TICK} tickFormatter={(v: number) => `${Math.round(v / 1e6)}tr`} width={52} />
            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} formatter={(v: number) => formatCurrencyVND(v)} />
            <Bar dataKey="value" name="Giá trị đặt" fill="#E0A327" />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm text-ink">
          <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">Mặt hàng</th><th>ĐVT</th><th className="text-right">SL 3 tháng trước đó</th><th className="text-right">SL 3 tháng gần nhất</th><th className="text-right">Giá trị 12 tháng</th><th className="text-right">Đặt cuối</th></tr></thead>
          <tbody>
            {data.items.map((i) => (
              <Fragment key={i.key}>
                <tr className="border-t border-gray-200/20">
                  <td className="py-2"><button className="text-left" onClick={() => setOpen(open === i.key ? null : i.key)}>{i.name}{i.codes.length > 1 && <span className="ml-1 text-xs text-amber-400">({i.codes.length} mã)</span>}</button></td>
                  <td>{i.unit ?? "—"}</td><td className="text-right">{qty(sum(i.monthly, prior))}</td><td className="text-right">{qty(sum(i.monthly, recent))}</td>
                  <td className="text-right">{formatCurrencyVND(i.value12)}</td><td className="text-right">{formatDateVN(i.lastOrderAt)}</td>
                </tr>
                {open === i.key && i.codes.map((c) => (
                  <tr key={c.code ?? ""} className="text-xs text-muted-foreground"><td className="py-1 pl-4">{c.code ?? "(không mã)"}</td><td></td><td colSpan={3} className="text-right">Tổng đã đặt {qty(c.quantity)}</td><td className="text-right">{formatDateVN(c.lastOrderAt)}</td></tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
        {data.items.length === 0 && <p className="py-3 text-sm text-muted-foreground">Chưa có đơn nào.</p>}
      </div>
      {(data.unmatched.length > 0 || data.aliases.length > 0) && (
        <div className="space-y-1 rounded-xl border border-gray-200/30 p-3 text-sm text-ink">
          <p className="font-semibold">Đơn ghi dưới tên hoặc mã khác</p>
          {data.aliases.map((a) => <p key={a.accountKey}>Đã gán: {a.accountName} {a.accountCode} {info.canManage && <button className="ml-2 text-xs text-alert" onClick={() => send.mutate({ url, method: "PATCH", data: { accountKey: a.accountKey } })}>Bỏ gán</button>}</p>)}
          {data.unmatched.map((u) => <p key={`${u.accountName}|${u.accountCode}`}>{u.accountName} {u.accountCode} · {u.lines} dòng · {formatCurrencyVND(u.value)} {info.canManage && <button className="ml-2 text-xs text-amber-400" onClick={() => send.mutate({ url, method: "POST", data: { accountName: u.accountName, accountCode: u.accountCode } })}>Gán vào khách này</button>}</p>)}
        </div>
      )}
    </div>
  );
}
