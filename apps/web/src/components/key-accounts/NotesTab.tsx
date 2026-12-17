"use client";
import { useQuery } from "@tanstack/react-query";
import { formatDateVN } from "@/lib/utils";
import { NOTE_TYPE_LABEL } from "@/lib/key-account";
import { getJson, useSend } from "./api";
import { SimpleForm } from "./SimpleForm";
import type { Info } from "./KeyProfile";
import { EmptyState } from "@/components/ux/states";

type N = { id: string; type: keyof typeof NOTE_TYPE_LABEL; content: string; createdAt: string; resolvedAt: string | null; author: { name: string } };

/** `attention`: mục "Lưu ý quan trọng"; ngược lại: chỉ đạo / cần sếp tham gia. */
export function NotesTab({ id, info, attention = false }: { id: string; info: Info; attention?: boolean }) {
  const url = `/api/key-accounts/${id}/notes`;
  const send = useSend(["key-notes", "key-info"]);
  const { data } = useQuery({ queryKey: ["key-notes", id], queryFn: () => getJson<{ notes: N[] }>(url) });
  const types = (attention ? ["ATTENTION"] : info.canManage ? ["DIRECTIVE", "NEED_BOSS"] : ["NEED_BOSS"]) as (keyof typeof NOTE_TYPE_LABEL)[];
  const notes = data?.notes.filter((n) => (n.type === "ATTENTION") === attention);
  const canClose = attention ? info.canEdit : info.canManage;
  return (
    <div className="space-y-3">
      {attention && notes?.length === 0 && <EmptyState title="Chưa có lưu ý nào" />}
      {notes?.map((n) => (
        <div key={n.id} className={`rounded-xl border border-gray-200/30 p-3 text-sm text-ink ${n.resolvedAt ? "opacity-60" : ""}`}>
          <p className="text-xs text-muted-foreground">{NOTE_TYPE_LABEL[n.type]} · {n.author.name} · {formatDateVN(n.createdAt)}{n.resolvedAt && ` · ${attention ? "hết hiệu lực" : "xong"} ${formatDateVN(n.resolvedAt)}`}</p>
          <p className="whitespace-pre-wrap">{n.content}</p>
          {canClose && !n.resolvedAt && <button className="text-xs text-amber-400" onClick={() => send.mutate({ url, method: "PATCH", data: { id: n.id } })}>{attention ? "Hết hiệu lực" : "Đã xử lý xong"}</button>}
        </div>
      ))}
      {info.canEdit && (
        <SimpleForm submit={attention ? "Thêm lưu ý" : "Gửi"} pending={send.isPending} initial={{ type: types[0] }} fields={[
          ...(attention ? [] : [{ name: "type", label: "Loại", type: "select" as const, options: types.map((t): [string, string] => [t, NOTE_TYPE_LABEL[t]]) }]),
          { name: "content", label: attention ? "Vấn đề cần lưu ý với khách" : "Nội dung", type: "textarea" },
        ]} onSubmit={(v) => send.mutateAsync({ url, method: "POST", data: v })} />
      )}
      {!attention && <p className="text-xs text-muted-foreground">Bản này chưa gửi thông báo; thông báo có ở bước sau.</p>}
    </div>
  );
}
