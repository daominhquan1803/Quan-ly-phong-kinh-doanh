"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { UxTabs } from "@/components/ux/UxTabs";
import { ShippingStatusOverview } from "./ShippingStatusOverview";
import { ProductionProgress } from "./ProductionProgress";
import { StockOrders, CancelledOrders } from "./LineStatePanel";

type Tab = "delivery" | "production" | "stock" | "cancelled";

/** Trang Tiến độ giao hàng: tình hình giao hàng và tiến độ sản xuất của hàng còn nợ. */
export function ShippingStatusTabs({ isAdmin }: { isAdmin: boolean }) {
  // Tin nhắc 8h mở thẳng tab tiến độ bằng ?tab=production.
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>(params.get("tab") === "production" ? "production" : "delivery");
  return (
    <div className="space-y-5">
      <UxTabs<Tab> label="Khu tiến độ giao hàng" value={tab} onChange={setTab} tabs={[["delivery", "Tình hình giao hàng"], ["production", "Tiến độ hàng hoá"], ["stock", "Đơn tồn"], ["cancelled", "Đã huỷ"]]} />
      {tab === "delivery" && <ShippingStatusOverview isAdmin={isAdmin} />}
      {tab === "production" && <ProductionProgress isAdmin={isAdmin} />}
      {tab === "stock" && <StockOrders />}
      {tab === "cancelled" && <CancelledOrders />}
    </div>
  );
}
