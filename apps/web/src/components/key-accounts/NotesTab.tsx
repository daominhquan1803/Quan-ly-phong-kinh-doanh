"use client";
import { useQuery } from "@tanstack/react-query";
import { formatDateVN } from "@/lib/utils";
import { NOTE_TYPE_LABEL } from "@/lib/key-account";
import { getJson, useSend } from "./api";
import { SimpleForm } from "./SimpleForm";
import type { Info } from "./KeyProfile";

type N = { id: string; type: keyof typeof NOTE_TYPE_LABEL; content: string; createdAt: string; resolvedAt: string | null; author: { name: string } };

export function NotesTab({ id, info }: { id: string; info: Info }) {
  const url = `/api/key-accounts/${id}/notes`;
  const send = useSend(["key-notes"]);
  const { data } = useQuery({ queryKey: ["key-notes", id], queryFn: () => getJson<{ notes: N[] }>(url) });
  const types = (info.canManage ? ["DIRECTIVE", "NEED_BOSS"] : ["NEED_BOSS"]) as (keyof typeof NOTE_TYPE_LABEL)[];
  return (
    <div className="space-y-3">
      {data?.notes.map((n) => (
        <div key={n.id} className={`rounded-xl border border-gray-200/30 p-3 text-sm text-ink ${n.resolvedAt ? "opacity-60" : ""}`}>
          <p className="text-xs text-muted-foreground">{NOTE_TYPE_LABEL[n.type]} · {n.author.name} · {formatDateVN(n.createdAt)}{n.resolvedAt && ` · xong ${formatDateVN(n.resolvedAt)}`}</p>
          <p>{n.content}</p>
          {info.canManage && !n.resolvedAt && <button className="text-xs text-amber-400" onClick={() => send.mutate({ url, method: "PATCH", data: { id: n.id } })}>Đã xử lý xong</button>}
        </div>
      ))}
      {info.canEdit && (
        <SimpleForm submit="Gửi" pending={send.isPending} initial={{ type: types[0] }} fields={[
          { name: "type", label: "Loại", type: "select", options: types.map((t) => [t, NOTE_TYPE_LABEL[t]]) },
          { name: "content", label: "Nội dung", type: "textarea" },
        ]} onSubmit={(v) => send.mutateAsync({ url, method: "POST", data: v })} />
      )}
      <p className="text-xs text-muted-foreground">Bản này chưa gửi thông báo; thông báo có ở bước sau.</p>
    </div>
  );
}
