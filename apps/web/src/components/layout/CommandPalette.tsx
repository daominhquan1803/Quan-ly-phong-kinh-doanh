"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { NAV_ITEMS, canSeeNavItem } from "./Sidebar";

/** Tìm nhanh trang: Ctrl+K (hoặc ⌘K) mở hộp, gõ để lọc, ↑↓ chọn, Enter mở, Esc đóng.
 * ponytail: chỉ tìm trong danh sách trang; thêm tìm khách/đơn khi có API tìm kiếm chung. */
export function CommandPalette({ role, accessLevel }: { role?: "ADMIN" | "SALES"; accessLevel?: "FULL" | "OPERATOR" | "VIEWER" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return NAV_ITEMS.filter((n) => canSeeNavItem(n, role, accessLevel)).filter((n) => !s || n.label.toLowerCase().includes(s) || (n.group ?? "").toLowerCase().includes(s));
  }, [q, role, accessLevel]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) {
      setQ("");
      setI(0);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, [open]);

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") setOpen(false);
    else if (e.key === "ArrowDown") (e.preventDefault(), setI((v) => Math.min(v + 1, items.length - 1)));
    else if (e.key === "ArrowUp") (e.preventDefault(), setI((v) => Math.max(v - 1, 0)));
    else if (e.key === "Enter" && items[i]) go(items[i].href);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="hidden items-center gap-2 rounded-xl border border-gray-200/80 px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-amber-500/40 hover:text-ink md:flex"
        aria-label="Tìm nhanh trang (Ctrl+K)"
      >
        <Search className="h-3.5 w-3.5" />
        <span>Tìm nhanh</span>
        <kbd className="rounded border border-gray-200/80 px-1 font-mono text-[10px]">Ctrl K</kbd>
      </button>
      {open && (
        <div className="fixed inset-0 z-[100] flex items-start justify-center bg-black/50 p-4 pt-[15vh] backdrop-blur-sm" onMouseDown={() => setOpen(false)}>
          <div role="dialog" aria-label="Tìm nhanh trang" className="page-enter w-full max-w-md overflow-hidden rounded-2xl border border-gray-200/80 bg-navy-900 shadow-card" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
            <div className="flex items-center gap-2 border-b border-gray-200/80 px-4 py-3">
              <Search className="h-4 w-4 text-muted-foreground" />
              <input ref={input} value={q} onChange={(e) => (setQ(e.target.value), setI(0))} placeholder="Gõ tên trang…" className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-muted2" />
            </div>
            <ul className="max-h-80 overflow-y-auto p-2" role="listbox">
              {items.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Không có trang phù hợp.</li>}
              {items.map((n, idx) => {
                const Icon = n.icon;
                return (
                  <li key={n.href} role="option" aria-selected={idx === i}>
                    <button type="button" onClick={() => go(n.href)} onMouseEnter={() => setI(idx)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm ${idx === i ? "bg-amber-500/10 text-ink" : "text-ink2"}`}>
                      <Icon className="h-4 w-4 shrink-0 text-amber-400" />
                      <span className="flex-1 truncate">{n.label}</span>
                      {n.group && <span className="text-[10px] text-muted2">{n.group}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
