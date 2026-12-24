"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { UxTabs } from "@/components/ux/UxTabs";
import { confirmDialog } from "@/components/ux/confirm";
import { REASON_LABEL, ROLE_LABEL, type ContactRole } from "@/lib/key-account";
import { getJson, useSend } from "./api";
import { SimpleForm } from "./SimpleForm";
import { ContactsTab } from "./ContactsTab";
import { PlanTab, isOverdue, type Action } from "./PlanTab";
import { IssuesTab } from "./IssuesTab";
import { PurchasesTab } from "./PurchasesTab";
import { NotesTab } from "./NotesTab";
import { KeyCareTab } from "@/components/care/CarePanel";

export type Info = {
  customer: { id: string; customerName: string; customerCode: string; salesEmployeeId: string | null; salesEmployeeName: string | null };
  keyAccount: { reason: keyof typeof REASON_LABEL; contactCycleDays: number | null; meetCycleDays: number };
  selling: boolean; contactCycle: number; missingRoles: ContactRole[]; users: { id: string; name: string }[]; attentions: { id: string; content: string }[]; canEdit: boolean; canManage: boolean;
};
type Tab = "overview" | "attention" | "contacts" | "plan" | "care" | "issues" | "purchases" | "notes";

export function KeyProfile({ id }: { id: string }) {
  const [tab, setTab] = useState<Tab>("overview");
  const router = useRouter();
  const send = useSend(["key-info", "key-accounts"]);
  const { data: info, error } = useQuery({ queryKey: ["key-info", id], queryFn: () => getJson<Info>(`/api/key-accounts/${id}`) });
  // Cùng queryKey với PlanTab nên dùng chung cache, không gọi API hai lần.
  const actions = useQuery({ queryKey: ["key-actions", id], queryFn: () => getJson<{ actions: Action[] }>(`/api/key-accounts/${id}/actions`) });
  if (error) return <p className="text-sm text-alert">{(error as Error).message}</p>;
  if (!info) return <p className="text-sm text-muted-foreground">Đang tải...</p>;
  const p = { id, info };
  return (
    <div className="space-y-4">
      <Link href="/khach-trong-diem" className="text-sm text-muted-foreground">← Danh sách</Link>
      <h1 className="text-xl font-bold text-ink">{info.customer.customerName}</h1>
      <div className="overflow-x-auto">
        <UxTabs<Tab> label="Hồ sơ khách trọng điểm" value={tab} onChange={setTab}
          alerts={actions.data?.actions.some(isOverdue) ? ["plan"] : []}
          tabs={[["overview", "Tổng quan"], ["attention", "Lưu ý quan trọng"], ["contacts", "Người liên hệ"], ["plan", "Mục tiêu & việc"], ["care", "Chăm sóc"], ["issues", "Vấn đề"], ["purchases", "Mua hàng"], ["notes", "Chỉ đạo"]]} />
      </div>
      {tab !== "attention" && info.attentions.length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-ink">
          <p className="font-semibold text-amber-400">Lưu ý quan trọng</p>
          {info.attentions.map((a) => <p key={a.id} className="whitespace-pre-wrap">• {a.content}</p>)}
        </div>
      )}
      {tab === "attention" && <NotesTab {...p} attention />}
      {tab === "overview" && (
        <div className="space-y-3 rounded-2xl border border-gray-200/30 p-4 text-sm text-ink">
          <p>{info.customer.customerCode} · {info.customer.salesEmployeeName ?? "Chưa gán NVKD"} · {REASON_LABEL[info.keyAccount.reason]}</p>
          <p>{info.selling ? "Đang bán" : "Đang tiếp cận"} · liên hệ {info.contactCycle} ngày/lần · gặp {info.keyAccount.meetCycleDays} ngày/lần</p>
          {info.missingRoles.length > 0 && <p className="text-amber-400">Thiếu người liên hệ vai trò: {info.missingRoles.map((r) => ROLE_LABEL[r]).join(", ")}</p>}
          {info.canManage && (
            <>
              <SimpleForm key={JSON.stringify(info.keyAccount)} submit="Lưu chu kỳ" pending={send.isPending}
                initial={{ reason: info.keyAccount.reason, contactCycleDays: info.keyAccount.contactCycleDays ?? undefined, meetCycleDays: info.keyAccount.meetCycleDays }}
                fields={[
                  { name: "reason", label: "Lý do", type: "select", options: Object.entries(REASON_LABEL) },
                  { name: "contactCycleDays", label: "Chu kỳ liên hệ (để trống = mặc định)", type: "number" },
                  { name: "meetCycleDays", label: "Chu kỳ gặp (ngày)", type: "number" },
                ]}
                onSubmit={(v) => send.mutateAsync({ url: "/api/key-accounts", method: "POST", data: { ...v, customerId: id, contactCycleDays: v.contactCycleDays ?? null } })} />
              <button className="text-sm text-alert" onClick={async () => {
                if (!(await confirmDialog("Đưa khách ra khỏi nhóm trọng điểm? Hồ sơ vẫn được giữ.", { okLabel: "Đưa ra" }))) return;
                await send.mutateAsync({ url: "/api/key-accounts", method: "PATCH", data: { customerId: id } });
                router.push("/khach-trong-diem");
              }}>Đưa ra khỏi nhóm</button>
            </>
          )}
        </div>
      )}
      {tab === "contacts" && <ContactsTab {...p} />}
      {tab === "plan" && <PlanTab {...p} />}
      {tab === "care" && <KeyCareTab customerId={id} canEdit={info.canEdit} />}
      {tab === "issues" && <IssuesTab {...p} />}
      {tab === "purchases" && <PurchasesTab {...p} />}
      {tab === "notes" && <NotesTab {...p} />}
    </div>
  );
}
