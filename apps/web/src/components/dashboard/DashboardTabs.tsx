"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { UxTabs } from "@/components/ux/UxTabs";
import { DashboardOverview } from "./DashboardOverview";
import { WarningsTab, type WarningsData } from "./WarningsTab";

type Tab = "overview" | "warnings";

export function DashboardTabs({ isAdmin }: { isAdmin: boolean }) {
  const [tab, setTab] = useState<Tab>("overview");
  const warnings = useQuery({
    queryKey: ["dashboard-warnings"],
    queryFn: async (): Promise<WarningsData> => {
      const res = await fetch("/api/dashboard/warnings");
      if (!res.ok) throw new Error("Không tải được cảnh báo");
      return res.json();
    },
  });
  const count = warnings.data?.cards.reduce((s, c) => s + c.total, 0) ?? 0;

  return (
    <div className="space-y-4">
      <UxTabs<Tab>
        label="Tổng quan"
        value={tab}
        onChange={setTab}
        tabs={[["overview", "Tổng quan"], ["warnings", count ? `Cảnh báo (${count})` : "Cảnh báo"]]}
        alerts={count ? ["warnings"] : []}
      />
      {tab === "overview" ? (
        <DashboardOverview isAdmin={isAdmin} />
      ) : (
        <WarningsTab data={warnings.data} error={warnings.isError} />
      )}
    </div>
  );
}
