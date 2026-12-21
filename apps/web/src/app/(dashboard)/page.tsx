import { auth } from "@/lib/auth";
import { DashboardOverview } from "@/components/dashboard/DashboardOverview";
import { ClockWeather } from "@/components/dashboard/ClockWeather";

export default async function DashboardPage() {
  const session = await auth();
  const isAdmin = session?.user?.role === "ADMIN";
  // Tên gọi = từ cuối của họ tên ("Đào Minh Quân" → "Quân").
  const given = (session?.user?.name ?? "").trim().split(/\s+/).pop() ?? "";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold leading-tight tracking-tight text-ink sm:text-4xl">
            Chào mừng trở lại{given ? "," : ""}
            {given && (
              <>
                <br />
                <span className="bg-gradient-to-r from-[#6b7cff] via-[#3d9bd0] to-[rgb(var(--c-mint-500))] bg-clip-text font-serif font-normal italic text-transparent">
                  {given}
                </span>
              </>
            )}
          </h1>
          <div className="mt-2 flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-[rgb(var(--c-mint-500)/0.3)] bg-[rgb(var(--c-mint-500)/0.1)] px-2.5 py-0.5 text-[11px] font-medium text-[rgb(var(--c-mint-500))]">
              {isAdmin ? "Trung tâm điều phối" : "Bàn làm việc NVKD"}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {isAdmin
              ? "Kế hoạch kinh doanh, đơn hàng quá hạn và công nợ toàn phòng"
              : "Kế hoạch kinh doanh và đơn hàng quá hạn của bạn"}
          </p>
        </div>
        <ClockWeather />
      </div>
      <DashboardOverview isAdmin={isAdmin} />
    </div>
  );
}
