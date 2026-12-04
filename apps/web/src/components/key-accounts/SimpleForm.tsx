"use client";
import { useState } from "react";
import { buttonClass, fieldClass } from "./ui";

export type Field = { name: string; label: string; type?: "text" | "date" | "number" | "textarea" | "select" | "checks"; options?: [string, string][] };

export function SimpleForm({ fields, initial = {}, submit, onSubmit, pending }: { fields: Field[]; initial?: Record<string, unknown>; submit: string; onSubmit: (v: Record<string, unknown>) => Promise<unknown>; pending?: boolean }) {
  const [v, setV] = useState<Record<string, unknown>>(initial);
  const set = (k: string, x: unknown) => setV((s) => ({ ...s, [k]: x }));
  return (
    <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); try { await onSubmit(v); setV(initial); } catch { /* useSend đã báo lỗi, giữ nội dung đã nhập */ } }}>
      {fields.map((f) => (
        <div key={f.name} className="text-xs text-muted-foreground">
          <p>{f.label}</p>
          {f.type === "textarea" ? (
            <textarea aria-label={f.label} className={fieldClass} rows={2} value={String(v[f.name] ?? "")} onChange={(e) => set(f.name, e.target.value)} />
          ) : f.type === "select" ? (
            <select aria-label={f.label} className={fieldClass} value={String(v[f.name] ?? "")} onChange={(e) => set(f.name, e.target.value || undefined)}>
              <option value="">— chọn —</option>
              {f.options!.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          ) : f.type === "checks" ? (
            <div className="flex flex-wrap gap-3 py-1 text-sm text-ink">
              {f.options!.map(([k, l]) => {
                const cur = (v[f.name] as string[] | undefined) ?? [];
                return <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={cur.includes(k)} onChange={(e) => set(f.name, e.target.checked ? [...cur, k] : cur.filter((x) => x !== k))} />{l}</label>;
              })}
            </div>
          ) : (
            <input aria-label={f.label} className={fieldClass} type={f.type ?? "text"} value={String(v[f.name] ?? "")} onChange={(e) => set(f.name, f.type === "number" ? (e.target.value ? Number(e.target.value) : undefined) : e.target.value || undefined)} />
          )}
        </div>
      ))}
      <button className={buttonClass} disabled={pending}>{submit}</button>
    </form>
  );
}
