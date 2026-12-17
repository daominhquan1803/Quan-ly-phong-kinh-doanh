"use client";

import { Fragment, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EmptyState, Skeleton } from "@/components/ux/states";
import { cn, formatCurrencyVND, formatDateVN } from "@/lib/utils";
import { KpiLockBar } from "@/components/kpi/KpiLockBar";
import { Pencil, ChevronDown, ChevronUp, Trash2 } from "lucide-react";

interface KpiRow {
  employeeId: string;
  employeeName: string;
  targetRevenue: number;
  actualRevenue: number;
  weightRevenue: number;
  revenuePct: number | null;
  scoreRevenue: number;
  revenueBonus: number;
  targetRevenueSX: number;
  actualRevenueSX: number;
  weightRevenueSX: number;
  revenueSXPct: number | null;
  scoreSX: number;
  revenueSXBonus: number;
  targetNewCustomers: number | null;
  actualNewCustomers: number | null;
  weightNewCustomers: number;
  scoreNewCustomers: number;
  debtOverduePct: number | null;
  scoreDebtOverdue: number;
  debtCollectionRatePct: number | null;
  scoreDebtCollection: number;
  visitTarget: number;
  approvedVisitCount: number;
  weightVisit: number;
  scoreVisit: number;
  violationCount: number;
  scoreAttitude: number;
  scoreWeek: number;
  defectCount?: number;
  defectPenalty: number;
  carePenalty?: number;
  profilePenalty?: number;
  careFraction?: number | null;
  totalScore: number;
  grade: "A" | "B" | "C" | "D" | "F";
  gradeLabel: string;
  bonusSuggestion: string;
}

interface DefectRow {
  id: string;
  reportNumber: string;
  employee: { id: string; name: string };
  reportDate: string;
  description: string;
  createdBy: { name: string };
}

interface EmployeeOption {
  id: string;
  name: string;
}

const GRADE_STYLE: Record<KpiRow["grade"], string> = {
  A: "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-[0_0_8px_rgba(16,185,129,0.25)] font-bold",
  B: "bg-info-500/20 text-info-300 border border-info-500/40 shadow-[0_0_8px_rgba(91,141,239,0.2)] font-semibold",
  C: "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-[0_0_8px_rgba(224,163,39,0.2)] font-semibold",
  D: "bg-orange-500/20 text-orange-300 border border-orange-500/40 font-medium",
  F: "bg-brandRed-500/25 text-alert border border-brandRed-500/40 shadow-[0_0_8px_rgba(200,16,46,0.3)] font-bold",
};

function pct(n: number | null): string {
  return n != null ? `${Math.round(n * 100)}%` : "—";
}

// debtOverduePct/debtCollectionRatePct đã lưu sẵn dạng số nguyên phần trăm (vd 25 = 25%) —
// chỉ hiện thêm "%", không nhân 100 như pct() ở trên.
function pctRaw(n: number | null): string {
  return n != null ? `${n}%` : "—";
}

function numOrDash(n: number | null): string {
  return n != null ? String(n) : "—";
}

export function KpiOverview({ isAdmin, isSystem }: { isAdmin: boolean; isSystem: boolean }) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showDefects, setShowDefects] = useState(false);
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["kpi-report", year, month],
    queryFn: async () => {
      const res = await fetch(`/api/kpi/report?year=${year}&month=${month}`);
      if (!res.ok) throw new Error("Không tải được báo cáo KPI");
      return res.json() as Promise<{ rows: KpiRow[] }>;
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2.5">
        <select
          value={month}
          onChange={(e) => setMonth(Number(e.target.value))}
          className="text-xs font-medium bg-card text-ink rounded-xl border border-white/10 py-2 px-3 focus:outline-none focus:ring-1 focus:ring-amber-500 shadow-sm"
        >
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
            <option key={m} value={m}>
              Tháng {m}
            </option>
          ))}
        </select>
        <select
          value={year}
          onChange={(e) => setYear(Number(e.target.value))}
          className="text-xs font-medium bg-card text-ink rounded-xl border border-white/10 py-2 px-3 focus:outline-none focus:ring-1 focus:ring-amber-500 shadow-sm"
        >
          {[year - 1, year, year + 1].map((y) => (
            <option key={y} value={y}>
              Năm {y}
            </option>
          ))}
        </select>
      </div>
      <KpiLockBar key={`${year}-${month}`} year={year} month={month} isSystem={isSystem} />

      <div className="glass-card border border-white/10 overflow-hidden shadow-[0_4px_24px_rgba(0,0,0,0.3)]">
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="bg-white/[0.04] text-muted-foreground border-b border-white/5 backdrop-blur-md">
              <tr>
                <th rowSpan={2} className="text-left font-semibold text-ink px-3.5 py-3 align-bottom sticky left-0 bg-brandNavy-900/90 backdrop-blur-md z-10 border-r border-white/5">Nhân viên</th>
                <th colSpan={3} className="text-center font-medium px-3 py-2 border-l border-white/5" title="Trọng số do Quản trị viên tự phân bổ riêng từng người, mặc định 30">Doanh số tổng</th>
                <th colSpan={4} className="text-center font-medium px-3 py-2 border-l border-white/5" title="Tỷ lệ đạt chỉ tiêu doanh số riêng nhóm hàng Sản xuất — lấy từ Kế hoạch kinh doanh. Trọng số mặc định 20">DS ngành Sản xuất</th>
                <th colSpan={4} className="text-center font-medium px-3 py-2 border-l border-white/5" title="Trọng số mặc định 10">KH mới</th>
                <th colSpan={3} className="text-center font-medium px-3 py-2 border-l border-white/5" title="Trọng số mặc định 10 — không còn trừ điểm hàng lỗi">CSKH / Đi gặp KH</th>
                <th colSpan={4} className="text-center font-medium px-3 py-2 border-l border-white/5">Công nợ (20đ)</th>
                <th colSpan={2} className="text-center font-medium px-3 py-2 border-l border-white/5" title="max(2 − số lần vi phạm, 0)">Thái độ (2đ)</th>
                <th rowSpan={2} className="text-right font-medium px-3 py-3 border-l border-white/5 align-bottom" title="Tổng điểm 0/1/2 của các tuần trong tháng (tháng 5 tuần quy về thang 4 tuần), từ Kế hoạch làm việc tuần">Điểm tuần (8đ)</th>
                <th rowSpan={2} className="text-right font-medium px-3 py-3 border-l border-white/5 align-bottom" title="Trừ 2đ mỗi biên bản hàng lỗi NVKD chịu trách nhiệm trong tháng, tối đa 10đ">Hàng lỗi</th>
                <th colSpan={3} className="text-center font-medium px-3 py-2 border-l border-white/5 text-amber-300">Tổng hợp</th>
                {isAdmin && <th rowSpan={2} className="px-3 py-3 align-bottom border-l border-white/5"></th>}
              </tr>
              <tr className="bg-white/[0.02] border-t border-white/5 text-muted2">
                <th className="text-right font-normal px-2.5 py-1.5 border-l border-white/5">%</th>
                <th className="text-right font-normal px-2.5 py-1.5">TS</th>
                <th className="text-right font-normal px-2.5 py-1.5">Điểm</th>
                <th className="text-right font-normal px-2.5 py-1.5 border-l border-white/5">Chỉ tiêu</th>
                <th className="text-right font-normal px-2.5 py-1.5">Thực tế</th>
                <th className="text-right font-normal px-2.5 py-1.5">TS</th>
                <th className="text-right font-normal px-2.5 py-1.5">Điểm</th>
                <th className="text-right font-normal px-2.5 py-1.5 border-l border-white/5">Chỉ tiêu</th>
                <th className="text-right font-normal px-2.5 py-1.5">Thực tế</th>
                <th className="text-right font-normal px-2.5 py-1.5">TS</th>
                <th className="text-right font-normal px-2.5 py-1.5">Điểm</th>
                <th className="text-right font-normal px-2.5 py-1.5 border-l border-white/5">Gặp KH</th>
                <th className="text-right font-normal px-2.5 py-1.5">TS</th>
                <th className="text-right font-normal px-2.5 py-1.5">Điểm</th>
                <th className="text-right font-normal px-2.5 py-1.5 border-l border-white/5">Quá hạn</th>
                <th className="text-right font-normal px-2.5 py-1.5">Điểm</th>
                <th className="text-right font-normal px-2.5 py-1.5">Thu hồi</th>
                <th className="text-right font-normal px-2.5 py-1.5">Điểm</th>
                <th className="text-right font-normal px-2.5 py-1.5 border-l border-white/5">Vi phạm</th>
                <th className="text-right font-normal px-2.5 py-1.5">Điểm</th>
                <th className="text-right font-semibold px-2.5 py-1.5 border-l border-white/5 text-ink">Tổng điểm</th>
                <th className="text-center font-semibold px-2.5 py-1.5 text-amber-300">Xếp loại</th>
                <th className="text-left font-normal px-2.5 py-1.5">Thưởng đề xuất</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {isLoading && (
                <tr>
                  <td colSpan={25} className="px-4 py-8 text-center text-muted-foreground">
                    <div className="inline-flex items-center gap-2">
                      <Skeleton label="Đang tải bảng đánh giá KPI..." rows={4} />
                    </div>
                  </td>
                </tr>
              )}
              {!isLoading && (data?.rows.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={25} className="px-4 py-8 text-center text-muted2">
                    Chưa có dữ liệu nhân viên.
                  </td>
                </tr>
              )}
              {data?.rows.map((r) => (
                <Fragment key={r.employeeId}>
                  <tr className="hover:bg-white/[0.02] transition-colors">
                    <td className="px-3.5 py-2.5 font-medium text-ink whitespace-nowrap sticky left-0 bg-brandNavy-900/90 backdrop-blur-md z-10 border-r border-white/5">
                      {r.employeeName}
                    </td>
                    <td
                      className="px-2.5 py-2 text-right border-l border-white/5 font-mono"
                      title={`${formatCurrencyVND(r.actualRevenue)} / ${formatCurrencyVND(r.targetRevenue)}`}
                    >
                      {pct(r.revenuePct)}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono text-muted2">{r.weightRevenue}</td>
                    <td
                      className="px-2.5 py-2 text-right font-mono font-semibold text-ink"
                      title={r.revenueBonus > 0 ? `Có thưởng vượt chỉ tiêu: +${r.revenueBonus}đ (đạt ${Math.round((r.revenuePct ?? 0) * 100)}% chỉ tiêu, từ 110% cứ mỗi 5% vượt thêm +1đ)` : undefined}
                    >
                      {r.scoreRevenue}
                      {r.revenueBonus > 0 && <span className="text-emerald-400 font-normal"> (+${r.revenueBonus})</span>}
                    </td>
                    <td className="px-2.5 py-2 text-right border-l border-white/5 font-mono text-muted2">
                      {r.targetRevenueSX > 0 ? formatCurrencyVND(r.targetRevenueSX) : "—"}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono text-ink" title={r.revenueSXPct != null ? `Đạt ${Math.round(r.revenueSXPct * 100)}% chỉ tiêu` : undefined}>
                      {formatCurrencyVND(r.actualRevenueSX)}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono text-muted2">{r.weightRevenueSX}</td>
                    <td
                      className="px-2.5 py-2 text-right font-mono font-semibold text-ink"
                      title={r.revenueSXBonus > 0 ? `Có thưởng vượt chỉ tiêu: +${r.revenueSXBonus}đ (đạt ${Math.round((r.revenueSXPct ?? 0) * 100)}% chỉ tiêu, từ 110% cứ mỗi 5% vượt thêm +1đ)` : undefined}
                    >
                      {r.scoreSX}
                      {r.revenueSXBonus > 0 && <span className="text-emerald-400 font-normal"> (+${r.revenueSXBonus})</span>}
                    </td>
                    <td className="px-2.5 py-2 text-right border-l border-white/5 font-mono text-muted2">{numOrDash(r.targetNewCustomers)}</td>
                    <td className="px-2.5 py-2 text-right font-mono text-ink">{numOrDash(r.actualNewCustomers)}</td>
                    <td className="px-2.5 py-2 text-right font-mono text-muted2">{r.weightNewCustomers}</td>
                    <td className="px-2.5 py-2 text-right font-mono font-semibold text-ink">{r.scoreNewCustomers}</td>
                    <td
                      className="px-2.5 py-2 text-right border-l border-white/5 font-mono text-muted2"
                      title={r.careFraction != null ? "Từ 12/2026: điểm CSKH theo lịch chăm sóc (50% chạm đúng hạn + 30% phủ khách A + 20% phản ứng cảnh báo & xử lý vấn đề)" : undefined}
                    >
                      {r.careFraction != null ? `${Math.round(r.careFraction * 100)}% lịch` : `${r.approvedVisitCount}/${r.visitTarget}`}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono text-muted2">{r.weightVisit}</td>
                    <td className="px-2.5 py-2 text-right font-mono font-semibold text-ink">{r.scoreVisit}</td>
                    <td className="px-2.5 py-2 text-right border-l border-white/5 font-mono text-muted2">{pctRaw(r.debtOverduePct)}</td>
                    <td className="px-2.5 py-2 text-right font-mono font-semibold text-ink">{r.scoreDebtOverdue}</td>
                    <td className="px-2.5 py-2 text-right font-mono text-muted2">{pctRaw(r.debtCollectionRatePct)}</td>
                    <td className="px-2.5 py-2 text-right font-mono font-semibold text-ink">{r.scoreDebtCollection}</td>
                    <td className="px-2.5 py-2 text-right border-l border-white/5 font-mono text-alert">{r.violationCount}</td>
                    <td className="px-2.5 py-2 text-right font-mono font-semibold text-ink">{r.scoreAttitude}</td>
                    <td className="px-2.5 py-2 text-right border-l border-white/5 font-mono font-semibold text-amber-300">{r.scoreWeek}</td>
                    <td className="px-2.5 py-2 text-right border-l border-white/5 font-mono font-semibold text-alert" title={`${r.defectCount ?? 0} biên bản hàng lỗi`}>
                      {r.defectPenalty > 0 ? `−${r.defectPenalty}` : "0"}
                      {(r.carePenalty ?? 0) > 0 && <span className="block text-[10px]" title="Kiểm tra chéo phát hiện ghi chăm sóc khống">ghi khống −{r.carePenalty}</span>}
                      {(r.profilePenalty ?? 0) > 0 && <span className="block text-[10px]" title="% hồ sơ đầy đủ khách A/B dưới 90% (−2đ) / dưới 70% (−5đ)">hồ sơ khách −{r.profilePenalty}</span>}
                    </td>
                    <td className="px-2.5 py-2 text-right border-l border-white/5 font-mono font-bold text-amber-400 text-sm">{r.totalScore}</td>
                    <td className="px-2.5 py-2 text-center">
                      <span className={cn("inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold", GRADE_STYLE[r.grade])}>
                        {r.gradeLabel}
                      </span>
                    </td>
                    <td className="px-2.5 py-2 text-muted2 whitespace-nowrap text-xs">{r.bonusSuggestion}</td>
                    {isAdmin && (
                      <td className="px-2.5 py-2 border-l border-white/5 text-center">
                        <button
                          onClick={() => setEditingId(editingId === r.employeeId ? null : r.employeeId)}
                          className="p-1.5 rounded-lg text-muted2 hover:text-amber-400 hover:bg-white/5 transition-colors"
                          title="Sửa chỉ tiêu KPI"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                  {isAdmin && editingId === r.employeeId && (
                    <tr>
                      <td colSpan={25} className="bg-amber-500/[0.03] border-y border-amber-500/20 px-5 py-4">
                        <KpiEditForm
                          row={r}
                          year={year}
                          month={month}
                          onSaved={() => {
                            setEditingId(null);
                            queryClient.invalidateQueries({ queryKey: ["kpi-report", year, month] });
                          }}
                          onCancel={() => setEditingId(null)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="glass-card border border-white/5 p-4 rounded-xl">
        <p className="text-xs text-muted2 leading-relaxed">
          <strong>Ghi chú cơ chế chấm điểm:</strong> Doanh số &amp; DS ngành Sản xuất lấy tự động từ Kế hoạch kinh doanh — đạt từ 110% chỉ tiêu trở
          lên, cứ mỗi 5% vượt thêm được cộng 1đ thưởng, không giới hạn trần. Trọng số 4 mục Doanh số/DS
          SX/KH mới/CSKH do Quản trị viên tự phân bổ riêng từng người (tổng luôn = 70). Điểm &quot;Đi gặp
          KH&quot; tự tính theo số lượt đăng ký đi công tác đã được duyệt trong tháng. Điểm tuần tự cộng từ
          Kế hoạch làm việc tuần. Thực tế KH mới tự đếm từ đơn hàng. Công nợ quá hạn &amp; Tỷ lệ thu hồi nợ tự tính từ
          trang Công nợ.
        </p>
      </div>

      {isAdmin && (
        <div className="glass-card border border-white/10 rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(0,0,0,0.3)]">
          <button
            onClick={() => setShowDefects((v) => !v)}
            className="w-full flex items-center justify-between px-5 py-3.5 text-sm font-semibold text-ink bg-white/[0.03] hover:bg-white/[0.06] transition-colors"
          >
            <span>Biên bản hàng lỗi tháng {month}/{year}</span>
            {showDefects ? <ChevronUp className="h-4 w-4 text-amber-400" /> : <ChevronDown className="h-4 w-4 text-muted2" />}
          </button>
          {showDefects && <DefectsPanel year={year} month={month} />}
        </div>
      )}
    </div>
  );
}

function KpiEditForm({
  row,
  year,
  month,
  onSaved,
  onCancel,
}: {
  row: KpiRow;
  year: number;
  month: number;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<Record<string, number | "">>({
    weightRevenue: row.weightRevenue,
    weightRevenueSX: row.weightRevenueSX,
    weightNewCustomers: row.weightNewCustomers,
    weightVisit: row.weightVisit,
    targetNewCustomers: row.targetNewCustomers ?? "",
    visitTarget: row.visitTarget,
    violationCount: row.violationCount,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const weightSum =
    Number(form.weightRevenue || 0) +
    Number(form.weightRevenueSX || 0) +
    Number(form.weightNewCustomers || 0) +
    Number(form.weightVisit || 0);

  function field(key: keyof typeof form, label: string, opts?: { step?: string }) {
    return (
      <label className="flex flex-col gap-1 text-xs text-muted2 font-medium">
        {label}
        <input
          type="number"
          step={opts?.step ?? "1"}
          value={form[key]}
          onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value === "" ? "" : Number(e.target.value) }))}
          className="bg-black/50 text-ink rounded-xl border border-white/10 py-1.5 px-3 text-xs font-mono focus:outline-none focus:border-amber-500/60 focus:ring-1 focus:ring-amber-500/50"
        />
      </label>
    );
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/kpi/entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: row.employeeId,
          year,
          month,
          weightRevenue: Number(form.weightRevenue) || 0,
          weightRevenueSX: Number(form.weightRevenueSX) || 0,
          weightNewCustomers: Number(form.weightNewCustomers) || 0,
          weightVisit: Number(form.weightVisit) || 0,
          targetNewCustomers: form.targetNewCustomers === "" ? null : Number(form.targetNewCustomers),
          visitTarget: Number(form.visitTarget) || 8,
          violationCount: form.violationCount === "" ? 0 : Number(form.violationCount),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Lưu thất bại");
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lưu thất bại");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-ink flex items-center gap-2">
          <span>Sửa chỉ tiêu KPI:</span>
          <span className="text-amber-400">{row.employeeName}</span>
        </p>
        <p className={cn("text-xs font-mono px-2.5 py-0.5 rounded-full border", weightSum === 70 ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30" : "bg-brandRed-500/10 text-alert border-brandRed-500/30 font-bold")}>
          Tổng 4 trọng số: {weightSum}/70
        </p>
      </div>
      <div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
          {field("weightRevenue", "Trọng số Doanh số tổng")}
          {field("weightRevenueSX", "Trọng số DS ngành SX")}
          {field("weightNewCustomers", "Trọng số KH mới")}
          {field("weightVisit", "Trọng số CSKH/Đi gặp KH")}
        </div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {field("targetNewCustomers", "Chỉ tiêu KH mới")}
        {field("visitTarget", "Chỉ tiêu lượt đi gặp KH/tháng")}
        {field("violationCount", "Vi phạm nội quy (lần)")}
      </div>
      <p className="text-xs text-muted2">
        Thực tế KH mới tự đếm từ đơn hàng. Công nợ quá hạn &amp; Tỷ lệ thu hồi nợ tự động lấy từ
        trang Công nợ.
      </p>
      {error && <p className="text-xs text-alert font-medium">{error}</p>}
      <div className="flex items-center gap-2 pt-1">
        <button
          onClick={handleSave}
          disabled={saving}
          className="rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 px-4 py-2 text-xs font-semibold text-black shadow-[0_0_15px_rgba(224,163,39,0.3)] disabled:opacity-50 transition-all"
        >
          {saving ? "Đang lưu..." : "Lưu thay đổi"}
        </button>
        <button onClick={onCancel} className="px-4 py-2 rounded-xl text-xs text-muted2 hover:text-ink hover:bg-white/5 transition-colors">
          Huỷ
        </button>
      </div>
    </div>
  );
}

/** Biên bản hàng lỗi trong tháng (lập/đóng ở trang Báo cáo hàng lỗi) — số biên bản mỗi người chịu trách nhiệm. */
function DefectsPanel({ year, month }: { year: number; month: number }) {
  const ym = `${year}-${String(month).padStart(2, "0")}`;
  const { data } = useQuery({
    queryKey: ["defects", "ALL", ym, ""],
    queryFn: async () => {
      const res = await fetch(`/api/defects?status=ALL&month=${ym}`);
      if (!res.ok) throw new Error("Không tải được");
      return res.json() as Promise<{ defects: { id: string; reportNumber: string; reportDate: string; customerName: string | null; status: "OPEN" | "CLOSED"; otherResponsible: string | null; responsibles: { user: { id: string; name: string } }[] }[] }>;
    },
  });
  const defects = data?.defects ?? [];
  const byPerson = new Map<string, number>();
  // Biên bản do bộ phận khác chịu trách nhiệm không tính cho ai.
  for (const d of defects) if (!d.otherResponsible) for (const r of d.responsibles) byPerson.set(r.user.name, (byPerson.get(r.user.name) ?? 0) + 1);
  return (
    <div className="px-5 pb-5 space-y-3 text-sm">
      <p className="text-xs text-muted2">
        Lập, sửa, đóng biên bản ở trang{" "}
        <a href="/defects" className="text-amber-400 hover:underline">
          Báo cáo hàng lỗi
        </a>
        . Mỗi biên bản tính cho từng người chịu trách nhiệm.
      </p>
      {defects.length === 0 ? (
        <EmptyState title="Chưa có biên bản hàng lỗi tháng này" />
      ) : (
        <>
          <p>
            {Array.from(byPerson.entries())
              .map(([name, n]) => `${name}: ${n}`)
              .join(" · ") || "Không có người chịu trách nhiệm (chỉ bộ phận khác)"}
          </p>
          <ul className="space-y-1">
            {defects.map((d) => (
              <li key={d.id} className="text-xs">
                <span className="font-mono text-amber-400">{d.reportNumber}</span> · {formatDateVN(d.reportDate)} · {d.customerName} ·{" "}
                {d.otherResponsible ? `Do ${d.otherResponsible} (không tính KPI)` : d.responsibles.map((r) => r.user.name).join(", ") || "—"} · {d.status === "OPEN" ? "Đang mở" : "Đã đóng"}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
