"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CONTACT_ROLES, ROLE_LABEL, type ContactRole } from "@/lib/key-account";
import { getJson, useSend } from "./api";
import { SimpleForm, type Field } from "./SimpleForm";
import type { Info } from "./KeyProfile";

type C = { id: string; name: string; roles: ContactRole[]; phone: string | null; email: string | null; relationNote: string | null; active: boolean };
const fields: Field[] = [
  { name: "name", label: "Họ tên" },
  { name: "roles", label: "Vai trò", type: "checks", options: CONTACT_ROLES.map((r) => [r, ROLE_LABEL[r]]) },
  { name: "phone", label: "Điện thoại" },
  { name: "email", label: "Email" },
  { name: "relationNote", label: "Ghi chú quan hệ", type: "textarea" },
];
const body = (c: Record<string, unknown>) => ({ name: c.name ?? "", roles: c.roles ?? [], phone: c.phone ?? null, email: c.email ?? null, relationNote: c.relationNote ?? null });

export function ContactsTab({ id, info }: { id: string; info: Info }) {
  const url = `/api/key-accounts/${id}/contacts`;
  const [editing, setEditing] = useState<C | null>(null);
  const send = useSend(["key-contacts", "key-info"]);
  const { data } = useQuery({ queryKey: ["key-contacts", id], queryFn: () => getJson<{ contacts: C[] }>(url) });
  return (
    <div className="space-y-3">
      {data?.contacts.map((c) => (
        <div key={c.id} className={`rounded-xl border border-gray-200/30 p-3 text-sm text-ink ${c.active ? "" : "opacity-50"}`}>
          <p className="font-semibold">{c.name} {!c.active && "(đã nghỉ)"}</p>
          <p className="text-muted-foreground">{c.roles.map((r) => ROLE_LABEL[r]).join(", ")} · {c.phone ?? "—"} · {c.email ?? "—"}</p>
          {c.relationNote && <p>{c.relationNote}</p>}
          {info.canEdit && (
            <p className="mt-1 flex gap-4 text-xs text-amber-400">
              <button onClick={() => setEditing(c)}>Sửa</button>
              <button onClick={() => send.mutate({ url, method: "PATCH", data: { id: c.id, ...body(c), active: !c.active } })}>{c.active ? "Đánh dấu đã nghỉ" : "Làm việc lại"}</button>
            </p>
          )}
        </div>
      ))}
      {info.canEdit && (
        <SimpleForm key={editing?.id ?? "new"} fields={fields} initial={editing ? body(editing) : {}} submit={editing ? "Lưu sửa" : "Thêm người liên hệ"} pending={send.isPending}
          onSubmit={async (v) => {
            await send.mutateAsync(editing ? { url, method: "PATCH", data: { id: editing.id, ...body(v) } } : { url, method: "POST", data: body(v) });
            setEditing(null);
          }} />
      )}
    </div>
  );
}
