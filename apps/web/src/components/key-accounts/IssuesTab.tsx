"use client";
import { useQuery } from "@tanstack/react-query";
import { formatCurrencyVND, formatDateVN } from "@/lib/utils";
import { promptDialog } from "@/components/ux/confirm";
import { ISSUE_TYPES, ISSUE_TYPE_LABEL } from "@/lib/customer-care";
import { getJson, useSend } from "./api";
import { SimpleForm } from "./SimpleForm";
import type { Info } from "./KeyProfile";

type Data = {
  issues: { id: string; type: keyof typeof ISSUE_TYPE_LABEL; description: string; dueDate: string; closedAt: string | null; resolution: string | null; owner: { name: string }; updates: { id: string; content: string; createdAt: string; author: { name: string } }[] }[];
  defects: { id: string; reportNumber: string; reportDate: string; description: string }[];
  lateOrders: { id: string; orderCode: string; expectedDeliveryDate: string }[];
  overdueDebts: { id: string; invoiceNumber: string | null; dueDate: string; remaining: number }[];
};

export function IssuesTab({ id, info }: { id: string; info: Info }) {
  const url = `/api/key-accounts/${id}/issues`;
  const send = useSend(["key-issues", "key-accounts"]);
  const { data } = useQuery({ queryKey: ["key-issues", id], queryFn: () => getJson<Data>(url) });
  async function act(issueId: string, title: string, close: boolean) {
    const text = await promptDialog(title, close ? "Đã xử lý thế nào" : "Diễn biến", { okLabel: "Lưu" });
    if (text?.trim()) send.mutate({ url, method: "PATCH", data: close ? { id: issueId, close: true, resolution: text } : { id: issueId, update: text } });
  }
  if (!data) return <p className="text-sm text-muted-foreground">Đang tải...</p>;
  const live = [
    ...data.defects.map((d) => ({ id: d.id, text: `Hàng lỗi ${d.reportNumber} (${formatDateVN(d.reportDate)}): ${d.description}` })),
    ...data.lateOrders.map((o) => ({ id: o.id, text: `Giao trễ: đơn ${o.orderCode}, hẹn ${formatDateVN(o.expectedDeliveryDate)}` })),
    ...data.overdueDebts.map((x) => ({ id: x.id, text: `Nợ quá hạn: hoá đơn ${x.invoiceNumber ?? "—"}, hạn ${formatDateVN(x.dueDate)}, còn ${formatCurrencyVND(x.remaining)}` })),
  ];
  return (
    <div className="space-y-3">
      {live.length > 0 && <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-ink">{live.map((x) => <p key={x.id}>{x.text}</p>)}</div>}
      {data.issues.map((i) => (
        <div key={i.id} className={`rounded-xl border border-gray-200/30 p-3 text-sm text-ink ${i.closedAt ? "opacity-60" : ""}`}>
          <p className="font-semibold">{ISSUE_TYPE_LABEL[i.type]}: {i.description}</p>
          <p className="text-muted-foreground">{i.owner.name} · hạn {formatDateVN(i.dueDate)}</p>
          {i.updates.map((u) => <p key={u.id}>{formatDateVN(u.createdAt)} {u.author.name}: {u.content}</p>)}
          {i.resolution && <p>Cách xử lý: {i.resolution}</p>}
          {info.canEdit && !i.closedAt && <p className="mt-1 flex gap-4 text-xs text-amber-400"><button onClick={() => act(i.id, i.description, false)}>Thêm diễn biến</button><button onClick={() => act(i.id, i.description, true)}>Đóng</button></p>}
        </div>
      ))}
      {info.canEdit && (
        <SimpleForm submit="Mở vấn đề" pending={send.isPending} fields={[
          { name: "type", label: "Loại", type: "select", options: ISSUE_TYPES.map((t) => [t, ISSUE_TYPE_LABEL[t]]) },
          { name: "description", label: "Mô tả", type: "textarea" },
          { name: "ownerId", label: "Người theo dõi", type: "select", options: info.users.map((u) => [u.id, u.name]) },
          { name: "dueDate", label: "Hạn (trống = 7 ngày)", type: "date" },
        ]} onSubmit={(v) => send.mutateAsync({ url, method: "POST", data: v })} />
      )}
    </div>
  );
}
