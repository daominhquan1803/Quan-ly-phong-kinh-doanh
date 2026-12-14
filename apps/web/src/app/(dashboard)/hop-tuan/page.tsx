import { CalendarCheck } from "lucide-react";
import { WeeklyReview } from "@/components/review/WeeklyReview";

export default function WeeklyReviewPage() {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="p-2.5 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
          <CalendarCheck className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-ink tracking-tight">Họp tuần</h1>
          <p className="text-xs text-muted2">Chỉ bàn đơn kẹt và quá hẹn. Nguồn: app báo giá.</p>
        </div>
      </div>
      <WeeklyReview />
    </div>
  );
}
