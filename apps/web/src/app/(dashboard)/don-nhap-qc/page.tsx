import { ClipboardCheck } from "lucide-react";
import { QcCheckPanel } from "@/components/qc-check/QcCheckPanel";

export default function DraftOrderQcPage() {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="p-2.5 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
          <ClipboardCheck className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-ink tracking-tight">Đơn nháp – Kiểm tra QC</h1>
          <p className="text-xs text-muted2">Đơn AMIS ở trạng thái Bản nháp: mã hàng đã đủ thông tin QC chưa.</p>
        </div>
      </div>
      <QcCheckPanel />
    </div>
  );
}
