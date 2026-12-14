"use client";

import { useState } from "react";
import { UxTabs } from "@/components/ux/UxTabs";
import { QuoteOverview } from "./QuoteOverview";
import { WeeklyReview } from "@/components/review/WeeklyReview";

export type QuoteTab = "list" | "hop-tuan";

/** Trang Báo giá: danh sách báo giá và màn Họp tuần. Mở thẳng Họp tuần bằng /quotes?tab=hop-tuan. */
export function QuoteTabs({ initialTab }: { initialTab: QuoteTab }) {
  const [tab, setTab] = useState<QuoteTab>(initialTab);
  return (
    <div className="space-y-5">
      <UxTabs<QuoteTab> label="Khu báo giá" value={tab} onChange={setTab} tabs={[["list", "Danh sách"], ["hop-tuan", "Họp tuần"]]} />
      {tab === "list" && <QuoteOverview />}
      {tab === "hop-tuan" && (
        <>
          <p className="text-xs text-muted2">Chỉ bàn đơn kẹt và quá hẹn, của mọi tháng. Nguồn: app báo giá.</p>
          <WeeklyReview />
        </>
      )}
    </div>
  );
}
