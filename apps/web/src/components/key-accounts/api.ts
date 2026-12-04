"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ux/toast";

export async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Không tải được dữ liệu");
  return body as T;
}
async function sendJson(url: string, method: "POST" | "PATCH", data: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Không lưu được");
  return body;
}
/** Ghi rồi làm mới các query có khoá đầu trong `keys`; lỗi hiện thành toast. */
export function useSend(keys: string[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { url: string; method: "POST" | "PATCH"; data: unknown }) => sendJson(v.url, v.method, v.data),
    onSuccess: () => {
      keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      toast("Đã lưu");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });
}
