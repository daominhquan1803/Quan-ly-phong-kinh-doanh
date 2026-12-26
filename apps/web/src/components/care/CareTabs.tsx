"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { UxTabs } from "@/components/ux/UxTabs";
import { CarePanel } from "./CarePanel";
import { CareTeam } from "./CareTeam";
import { NewCustomers } from "./NewCustomers";
import { PatternAdmin } from "./PatternAdmin";

type Tab = "log" | "new" | "team" | "pattern";

/** Ba tab của trang Chăm sóc: ghi nhanh (NVKD dùng hằng ngày) và thống kê phòng (quản trị mặc định mở tab này). */
export function CareTabs({ defaultTab, canVerify, isAdmin, userId }: { defaultTab: Tab; canVerify: boolean; isAdmin: boolean; userId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const customer = params.get("customer") ?? "";
  const [tab, setTab] = useState<Tab>(customer ? "log" : isAdmin && params.get("tab") === "pattern" ? "pattern" : defaultTab);

  function openCustomer(id: string) {
    router.push(`/cham-soc?customer=${id}`);
    setTab("log");
  }

  return (
    <div className="space-y-6">
      <UxTabs<Tab> label="Khu chăm sóc khách" value={tab} onChange={setTab} tabs={[["log", "Ghi chăm sóc"], ["new", "Khách hàng mới"], ["team", "Thống kê phòng"], ...(isAdmin ? ([["pattern", "Kiểu mua"]] as [Tab, string][]) : [])]} />
      {tab === "log" && <CarePanel key={customer} isBoss={canVerify} />}
      {tab === "pattern" && isAdmin && <PatternAdmin canDecide={canVerify} />}
      {tab === "new" && <NewCustomers userId={userId} isBoss={canVerify} />}
      {tab === "team" && <CareTeam onOpenCustomer={openCustomer} canVerify={canVerify} />}
    </div>
  );
}
