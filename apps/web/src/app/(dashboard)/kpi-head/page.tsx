import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { HeadKpiPage } from "@/components/kpi-head/HeadKpiPage";

export default async function KpiHeadRoute() {
  const session = await auth();
  if (session?.user?.role !== "ADMIN") redirect("/");
  return (
    <div className="space-y-6">
      <div className="border-b border-white/10 pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-white">KPI Trưởng phòng kinh doanh</h1>
        <p className="text-xs text-gray-400 mt-0.5">Điểm tháng (100đ) và điểm tuần, tự tính từ dữ liệu app — dùng để báo cáo giám đốc</p>
      </div>
      <HeadKpiPage />
    </div>
  );
}
