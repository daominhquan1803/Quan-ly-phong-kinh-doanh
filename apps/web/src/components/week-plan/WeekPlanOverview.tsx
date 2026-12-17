"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useSession } from "next-auth/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Skeleton, EmptyState } from "@/components/ux/states";
import { ChevronLeft, ChevronRight, Pencil, Plus, Trash2, UploadCloud, Info, Save, X } from "lucide-react";
import { NATIONALITIES, SCALE_KEYS, SCALE_LABEL } from "@/lib/week-plan-entry";
import { cn, formatDateVN } from "@/lib/utils";
import { LeadMxhWeek, LeadScanReport } from "./LeadScanSection";

type Metric = "NEW_CONTACT" | "NEW_MEETING" | "EXISTING_VISIT" | "NEW_CUSTOMER_SALE" | "NEW_QUOTE" | "BUSINESS_TRIP";
const METRICS: Metric[] = ["NEW_CONTACT", "NEW_MEETING", "EXISTING_VISIT", "NEW_CUSTOMER_SALE", "NEW_QUOTE", "BUSINESS_TRIP"];
const MANUAL_METRICS: Metric[] = ["NEW_CONTACT", "NEW_MEETING"];
const WEIGHT_TOTAL = 100;

const METRIC_LABEL: Record<Metric, string> = {
  NEW_CONTACT: "KH liên hệ mới",
  NEW_MEETING: "KH mới hẹn gặp được",
  EXISTING_VISIT: "KH cũ liên hệ thăm hỏi",
  NEW_CUSTOMER_SALE: "KH mới bán được hàng",
  NEW_QUOTE: "Báo giá mới",
  BUSINESS_TRIP: "Buổi đi công tác",
};
const METRIC_NOTE: Record<Metric, string> = {
  NEW_CONTACT: "Khách chưa từng mua, hoặc khách cũ dừng mua ≥ 1 năm tính từ đơn cuối — tự ghi danh sách bên dưới. Mỗi khách chỉ tính 1 lần trong tháng (ghi lại ở tuần sau, hoặc NVKD khác ghi lại cùng khách, không tính thêm — khách tính cho người ghi trước).",
  NEW_MEETING: "Khách chưa từng mua, hoặc khách cũ dừng mua ≥ 1 năm tính từ đơn cuối — tự ghi danh sách bên dưới. Mỗi khách chỉ tính 1 lần trong tháng, cho người ghi trước.",
  EXISTING_VISIT: "Tự động — khách cũ (đang mua, hoặc dừng mua < 1 năm) được gặp qua Đăng ký đi công tác đã duyệt (tính cả người hỗ trợ) hoặc được chăm sóc (gọi, nhắn Zalo, gặp) ở trang Chăm sóc khách. Tính theo số khách khác nhau: 1 khách chăm sóc nhiều lần trong tuần vẫn tính 1.",
  NEW_CUSTOMER_SALE: "Tự động từ Đơn hàng — khách chưa từng mua, hoặc dừng mua ≥ 1 năm (đối chiếu toàn công ty).",
  NEW_QUOTE: "Tự động từ Báo giá — cần gán \"Mã Báo giá\" ở trang Nhân viên.",
  BUSINESS_TRIP: "Tự động từ Đăng ký đi công tác — mỗi ngày tính 1 buổi.",
};

interface Employee { id: string; name: string }
interface ReportCell { target: number; actual: number; weight: number; point: number }
interface ReportRow {
  employeeId: string;
  employeeName: string;
  metrics: Record<Metric, ReportCell>;
  totalTarget: number;
  totalActual: number;
  totalWeight: number;
  totalPoints: number;
  weekGrade: 0 | 1 | 2;
}
interface EntryLock { locked: boolean; deadlineDay: string }
interface SummaryResponse { weekStart: string; rows: ReportRow[]; isAdmin: boolean; entryLock?: EntryLock }
interface ResultEntry {
  id: string;
  missing?: string[];
  contactName?: string | null;
  contactPhone?: string | null;
  status?: "COUNTED" | "INCOMPLETE" | "DUPLICATE" | "EXISTING" | "NO_TRIP";
  lastOrderDate?: string;
  lastOrderCustomer?: string | null;
  firstDate?: string;
  firstEmployeeName?: string | null;
  nationality?: string | null;
  scale?: string | null;
  need?: string | null;
  workDone?: string | null;
  nextAction?: string | null;
  nextActionAt?: string | null;
  entryDate: string;
  customerName: string;
  address: string | null;
  content: string | null;
  productInterest: string | null;
  contactInfo: string | null;
}

// ---- "Tuần" riêng của Kế hoạch làm việc tuần — luôn đúng 4 tuần/tháng, không vắt qua tháng ----
// (bản JS thuần dùng ở client, khớp 1-1 với apps/web/src/lib/week-plan.ts phía server).

function firstMondayOnOrAfter(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = x.getDay();
  const diff = day === 1 ? 0 : day === 0 ? 1 : 8 - day;
  x.setDate(x.getDate() + diff);
  return x;
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function getMonthWeekRanges(year: number, month: number) {
  const monthStart = new Date(year, month - 1, 1);
  const monthEnd = new Date(year, month, 0);
  // PHẢI khớp getMonthWeekRanges ở lib/week-plan.ts (file đó import prisma nên client không dùng được).
  const DAY = 86400000;
  const firstMon = firstMondayOnOrAfter(monthStart);
  const stubDays = Math.round((firstMon.getTime() - monthStart.getTime()) / DAY);
  const starts: Date[] = [monthStart];
  for (let m = stubDays >= 4 ? firstMon : addDays(firstMon, 7); m <= monthEnd; m = addDays(m, 7)) starts.push(m);
  const tailDays = Math.round((monthEnd.getTime() - starts[starts.length - 1].getTime()) / DAY) + 1;
  if (tailDays < 4 && starts.length > 1) starts.pop();
  return starts.map((start, i) => ({
    weekIndex: i + 1,
    start,
    end: i + 1 < starts.length ? addDays(starts[i + 1], -1) : monthEnd,
  }));
}
function findMonthWeek(d: Date) {
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const ranges = getMonthWeekRanges(year, month);
  const key = new Date(year, d.getMonth(), d.getDate()).getTime();
  const match = ranges.find((r) => key >= r.start.getTime() && key <= r.end.getTime()) ?? ranges[0];
  return { ...match, year, month };
}
function startOfCurrentMonthWeek(d: Date): Date {
  return findMonthWeek(d).start;
}
function adjacentWeekStart(weekStart: Date, direction: 1 | -1): Date {
  const { year, month, weekIndex } = findMonthWeek(weekStart);
  const cur = getMonthWeekRanges(year, month);
  const targetIndex = weekIndex + direction;
  if (targetIndex >= 1 && targetIndex <= cur.length) return cur[targetIndex - 1].start;
  const other = getMonthWeekRanges(year, month + direction);
  return direction < 0 ? other[other.length - 1].start : other[0].start;
}
function fmtDM(d: Date): string {
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function weekLabel(weekStart: Date): string {
  const { year, month, weekIndex, start, end } = findMonthWeek(weekStart);
  return `Tuần ${weekIndex} tháng ${month} (${fmtDM(start)} – ${fmtDM(end)}/${year})`;
}
function toISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function pct(actual: number, target: number): number {
  if (target <= 0) return actual > 0 ? 100 : 0;
  return Math.round((actual / target) * 100);
}
function barColor(p: number): string {
  if (p >= 100) return "bg-success-600";
  return "bg-alert"; // chưa đạt chỉ tiêu -> đỏ tươi
}
function gradeBadge(g: 0 | 1 | 2): { label: string; cls: string } {
  if (g === 2) return { label: "Đạt chuẩn", cls: "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-[0_0_8px_rgba(16,185,129,0.25)] font-bold" };
  if (g === 1) return { label: "Cần cố gắng", cls: "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-[0_0_8px_rgba(224,163,39,0.2)] font-semibold" };
  return { label: "Chưa đạt", cls: "bg-brandRed-500/25 text-alert border border-brandRed-500/40 shadow-[0_0_8px_rgba(200,16,46,0.3)] font-bold" };
}

type PageTab = "progress" | "entry" | "lead" | "targets";

export function WeekPlanOverview({ isAdmin }: { isAdmin: boolean }) {
  const { data: session } = useSession();
  const currentUserId = session?.user?.id;
  const queryClient = useQueryClient();

  const [weekStart, setWeekStart] = useState(() => startOfCurrentMonthWeek(new Date()));
  const weekStartISO = weekStart.toISOString();
  const [tab, setTab] = useState<PageTab>("progress");

  const { data: employeesData } = useQuery({
    queryKey: ["employees"],
    queryFn: async () => {
      const res = await fetch("/api/employees");
      if (!res.ok) throw new Error("Không tải được danh sách nhân viên");
      return res.json() as Promise<{ users: Employee[] }>;
    },
    enabled: isAdmin,
  });

  const { data: summary, isLoading: summaryLoading } = useQuery({
    queryKey: ["week-plan-summary", weekStartISO],
    queryFn: async () => {
      const res = await fetch(`/api/week-plan/summary?weekStart=${encodeURIComponent(weekStartISO)}`);
      if (!res.ok) throw new Error("Không tải được báo cáo tiến độ");
      return res.json() as Promise<SummaryResponse>;
    },
  });

  const [entryEmployeeId, setEntryEmployeeId] = useState<string>("");
  useEffect(() => {
    if (isAdmin) {
      if (!entryEmployeeId && summary?.rows.length) setEntryEmployeeId(summary.rows[0].employeeId);
    } else if (currentUserId) {
      setEntryEmployeeId(currentUserId);
    }
  }, [isAdmin, currentUserId, summary, entryEmployeeId]);

  const tabs: { key: PageTab; label: string }[] = [
    { key: "progress", label: "Tiến độ tuần" },
    { key: "entry", label: "Nhập kết quả" },
    { key: "lead", label: "Lead MXH" },
    ...(isAdmin ? [{ key: "targets" as PageTab, label: "Giao chỉ tiêu" }] : []),
  ];

  return (
    <div className="space-y-6">
      <div role="tablist" className="flex items-center gap-1 border-b border-white/10 overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "px-4 py-2.5 text-sm whitespace-nowrap border-b-2 -mb-px transition-colors",
              tab === t.key ? "border-amber-400 text-amber-300 font-semibold" : "border-transparent text-muted-foreground hover:text-ink"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <WeekNav weekStart={weekStart} onChange={setWeekStart} />

      {tab === "targets" && isAdmin && (
        <TargetGrid
          weekStartISO={weekStartISO}
          rows={summary?.rows ?? []}
          isLoading={summaryLoading}
          onSaved={() => queryClient.invalidateQueries({ queryKey: ["week-plan-summary"] })}
        />
      )}

      {tab === "progress" && <ProgressReport rows={summary?.rows ?? []} isLoading={summaryLoading} isAdmin={isAdmin} weekStartISO={weekStartISO} />}

      {tab === "lead" && (
        <>
          <LeadMxhWeek weekStartISO={weekStartISO} isAdmin={isAdmin} />
          <LeadScanReport isAdmin={isAdmin} />
        </>
      )}

      {tab === "entry" && (
        <ResultEntrySection
          weekStart={weekStart}
          weekStartISO={weekStartISO}
          isAdmin={isAdmin}
          entryLock={summary?.entryLock}
          employees={employeesData?.users ?? []}
          entryEmployeeId={entryEmployeeId}
          onEmployeeChange={setEntryEmployeeId}
          onChanged={() => queryClient.invalidateQueries({ queryKey: ["week-plan-summary"] })}
        />
      )}
    </div>
  );
}

function WeekNav({ weekStart, onChange }: { weekStart: Date; onChange: (d: Date) => void }) {
  const isCurrent = toISODate(weekStart) === toISODate(startOfCurrentMonthWeek(new Date()));
  return (
    <div className="flex items-center justify-between flex-wrap gap-3">
      <div className="flex items-center gap-2">
        <button
          onClick={() => onChange(adjacentWeekStart(weekStart, -1))}
          className="p-2 rounded-xl border border-white/10 bg-white/[0.03] text-muted-foreground hover:text-ink hover:bg-white/[0.08] transition-all"
          aria-label="Tuần trước"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="glass-card border border-white/10 px-5 py-2 text-sm font-bold text-ink min-w-[280px] text-center shadow-[0_0_15px_rgba(0,0,0,0.3)]">
          <span className="text-amber-400 font-mono mr-2">●</span>
          {weekLabel(weekStart)}
        </div>
        <button
          onClick={() => onChange(adjacentWeekStart(weekStart, 1))}
          className="p-2 rounded-xl border border-white/10 bg-white/[0.03] text-muted-foreground hover:text-ink hover:bg-white/[0.08] transition-all"
          aria-label="Tuần sau"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      {!isCurrent && (
        <button
          onClick={() => onChange(startOfCurrentMonthWeek(new Date()))}
          className="text-xs font-semibold text-amber-400 hover:text-amber-300 px-3 py-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 transition-all"
        >
          ← Về tuần hiện tại
        </button>
      )}
    </div>
  );
}

// ---------------- Giao chỉ tiêu + trọng số tuần (ADMIN) ----------------

function TargetGrid({
  weekStartISO,
  rows,
  isLoading,
  onSaved,
}: {
  weekStartISO: string;
  rows: ReportRow[];
  isLoading: boolean;
  onSaved: () => void;
}) {
  const [targetEdits, setTargetEdits] = useState<Record<string, number>>({});
  const [weightEdits, setWeightEdits] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setTargetEdits({});
    setWeightEdits({});
    setSavedMsg(null);
  }, [weekStartISO]);

  function targetFor(employeeId: string, metric: Metric): number {
    const key = `${employeeId}:${metric}`;
    return targetEdits[key] ?? rows.find((r) => r.employeeId === employeeId)?.metrics[metric]?.target ?? 0;
  }
  function weightFor(employeeId: string, metric: Metric): number {
    const key = `${employeeId}:${metric}`;
    return weightEdits[key] ?? rows.find((r) => r.employeeId === employeeId)?.metrics[metric]?.weight ?? 0;
  }
  function weightSumFor(employeeId: string): number {
    return METRICS.reduce((s, m) => s + weightFor(employeeId, m), 0);
  }

  async function handleSave() {
    if (Object.keys(targetEdits).length === 0 && Object.keys(weightEdits).length === 0) return;
    setSaving(true);
    setSavedMsg(null);
    // Chỉ gửi trọn bộ 6 mục cho NHỮNG NHÂN VIÊN thực sự có ô vừa sửa (không phải mọi người đang
    // hiển thị) — để API validate tổng trọng số = 100 đúng người đó, không chặn nhầm lưu vì các
    // nhân viên KHÁC (chưa từng đụng tới) đang có trọng số 0.
    const editedEmployeeIds = new Set(
      [...Object.keys(targetEdits), ...Object.keys(weightEdits)].map((key) => key.split(":")[0])
    );
    const targets = rows
      .filter((r) => editedEmployeeIds.has(r.employeeId))
      .flatMap((r) =>
        METRICS.map((m) => ({
          employeeId: r.employeeId,
          metric: m,
          targetValue: targetFor(r.employeeId, m),
          weight: weightFor(r.employeeId, m),
        }))
      );
    const res = await fetch("/api/week-plan/targets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weekStart: weekStartISO, targets }),
    });
    if (res.ok) {
      setTargetEdits({});
      setWeightEdits({});
      setSavedMsg("Đã lưu chỉ tiêu tuần.");
      onSaved();
    } else {
      const json = await res.json().catch(() => ({}));
      setSavedMsg(json.error ?? "Lưu chỉ tiêu thất bại");
    }
    setSaving(false);
  }

  return (
    <div className="glass-card border border-white/10 p-5 rounded-2xl shadow-[0_4px_24px_rgba(0,0,0,0.3)]">
      <div className="flex items-center justify-between gap-3 mb-1">
        <h2 className="font-semibold text-ink text-sm tracking-wide">Giao chỉ tiêu &amp; trọng số tuần</h2>
        <button
          onClick={handleSave}
          disabled={saving || (Object.keys(targetEdits).length === 0 && Object.keys(weightEdits).length === 0)}
          className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 px-4 py-2 text-xs font-semibold text-black shadow-[0_0_15px_rgba(224,163,39,0.3)] disabled:opacity-40 transition-all"
        >
          <Save className="h-3.5 w-3.5" /> Lưu chỉ tiêu
        </button>
      </div>
      <p className="text-xs text-muted2 mb-4">
        Có thể giao trước cho các tuần tương lai — chỉ Quản trị viên nhập được. Tổng 6 trọng số của mỗi người bắt buộc = 100.
      </p>
      {savedMsg && <p className="text-xs text-amber-500 mb-3">{savedMsg}</p>}
      {isLoading ? (
        <Skeleton rows={4} />
      ) : rows.length === 0 ? (
        <EmptyState title="Chưa có nhân viên nào đủ điều kiện (cần gán Mã AMIS ở trang Nhân viên)" />
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="font-medium px-3 py-2">Nhân viên</th>
                {METRICS.map((m) => (
                  <th key={m} colSpan={2} className="font-medium px-3 py-2 text-center border-l border-gray-100">
                    {METRIC_LABEL[m]}
                  </th>
                ))}
                <th className="font-medium px-3 py-2 text-center border-l border-gray-100">Tổng trọng số</th>
              </tr>
              <tr className="text-left text-[10px] text-muted2">
                <th></th>
                {METRICS.map((m) => (
                  <Fragment2 key={m}>
                    <th className="font-normal px-2 py-1 text-center border-l border-gray-100">Chỉ tiêu</th>
                    <th className="font-normal px-2 py-1 text-center">Trọng số</th>
                  </Fragment2>
                ))}
                <th></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r) => {
                const wSum = weightSumFor(r.employeeId);
                return (
                  <tr key={r.employeeId}>
                    <td className="px-3 py-2 font-medium text-ink whitespace-nowrap">{r.employeeName}</td>
                    {METRICS.map((m) => (
                      <Fragment2 key={m}>
                        <td className="px-2 py-2 text-center border-l border-gray-100">
                          <input
                            type="number"
                            min={0}
                            value={targetFor(r.employeeId, m)}
                            onChange={(e) =>
                              setTargetEdits((prev) => ({ ...prev, [`${r.employeeId}:${m}`]: Number(e.target.value) }))
                            }
                            className="w-14 text-center text-xs font-mono bg-black/50 text-ink rounded-lg border border-white/10 py-1 px-1 focus:outline-none focus:border-amber-500/60 focus:ring-1 focus:ring-amber-500/50"
                          />
                        </td>
                        <td className="px-2 py-2 text-center">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={weightFor(r.employeeId, m)}
                            onChange={(e) =>
                              setWeightEdits((prev) => ({ ...prev, [`${r.employeeId}:${m}`]: Number(e.target.value) }))
                            }
                            className="w-14 text-center text-xs font-mono bg-black/50 text-ink rounded-lg border border-white/10 py-1 px-1 focus:outline-none focus:border-amber-500/60 focus:ring-1 focus:ring-amber-500/50"
                          />
                        </td>
                      </Fragment2>
                    ))}
                    <td className={cn("px-3 py-2 text-center font-semibold border-l border-gray-100", wSum === WEIGHT_TOTAL ? "text-success-600" : "text-alert")}>
                      {wSum}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// Fragment không cần key riêng ngoài key trên phần tử cha — đặt tên khác "Fragment" của React để
// khỏi phải import thêm, dùng luôn React.Fragment qua JSX runtime tự động.
function Fragment2({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

// ---------------- Báo cáo tiến độ ----------------

interface DetailItem {
  date: string | null;
  title: string;
  subtitle: string | null;
  note: string | null;
  counted: boolean;
}
interface SelectedCell {
  employeeId: string;
  employeeName: string;
  metric: Metric;
  actual: number;
  target: number;
}

function MetricDetailModal({ selected, weekStartISO, onClose }: { selected: SelectedCell; weekStartISO: string; onClose: () => void }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["week-plan-detail", weekStartISO, selected.employeeId, selected.metric],
    queryFn: async () => {
      const params = new URLSearchParams({ weekStart: weekStartISO, employeeId: selected.employeeId, metric: selected.metric });
      const res = await fetch(`/api/week-plan/detail?${params.toString()}`);
      if (!res.ok) throw new Error("Không tải được danh sách chi tiết");
      return res.json() as Promise<{ items: DetailItem[] }>;
    },
  });
  const items = data?.items ?? [];
  const countedCount = items.filter((i) => i.counted).length;

  // Portal ra document.body: .glass-card (chứa Báo cáo tiến độ) có backdrop-blur nên là khung chứa
  // của mọi phần tử position:fixed bên trong — không portal thì cửa sổ bị bó theo kích thước thẻ
  // (rất cao trên điện thoại) và nằm ngoài tầm nhìn.
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="w-full max-w-2xl max-h-[80vh] overflow-y-auto rounded-2xl border border-white/10 bg-card p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">
              {selected.employeeName} — {METRIC_LABEL[selected.metric]}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Thực tế {selected.actual}/{selected.target} · {METRIC_NOTE[selected.metric]}
            </p>
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-muted-foreground hover:bg-white/10 hover:text-ink" aria-label="Đóng">
            <X className="h-4 w-4" />
          </button>
        </div>

        {isLoading ? (
          <p className="text-sm text-muted-foreground">Đang tải...</p>
        ) : isError ? (
          <p className="text-sm text-alert">Không tải được danh sách chi tiết.</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có dòng nào trong tuần này.</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted-foreground">
              {countedCount} dòng được tính{items.length > countedCount ? ` · ${items.length - countedCount} dòng không tính (làm mờ)` : ""}
            </p>
            <ul className="divide-y divide-white/5">
              {items.map((it, i) => (
                <li key={i} className={cn("py-2.5", !it.counted && "opacity-50")}>
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-medium text-ink">{it.title}</p>
                    {it.date && <span className="shrink-0 text-xs font-mono text-muted-foreground">{formatDateVN(it.date)}</span>}
                  </div>
                  {it.subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{it.subtitle}</p>}
                  {it.note && <p className="mt-0.5 text-xs text-amber-400/80">{it.note}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}

function ProgressReport({
  rows,
  isLoading,
  isAdmin,
  weekStartISO,
}: {
  rows: ReportRow[];
  isLoading: boolean;
  isAdmin: boolean;
  weekStartISO: string;
}) {
  const [selected, setSelected] = useState<SelectedCell | null>(null);
  return (
    <div className="glass-card border border-white/10 p-5 rounded-2xl shadow-[0_4px_24px_rgba(0,0,0,0.3)]">
      <div className="flex items-center justify-between mb-1">
        <h2 className="font-semibold text-ink text-sm tracking-wide">Báo cáo tiến độ tuần</h2>
        <span className="text-xs text-amber-400 font-mono">● Real-time sync</span>
      </div>
      <p className="text-xs text-muted2 mb-4">
        Điểm từng mục = tỉ lệ hoàn thành × trọng số. Tổng điểm tuần quy về Điểm tuần 0/1/2 (80-100 → Đạt, 60-79 → Cần
        cố gắng, dưới 60 → Không hoàn thành) — cộng dồn các tuần vào KPI tháng (tối đa 8đ; tháng 5 tuần quy về thang 4 tuần).
      </p>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Đang tải...</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa có dữ liệu.</p>
      ) : (
        <div className="space-y-5">
          {rows.map((r) => {
            const badge = gradeBadge(r.weekGrade);
            return (
              <div key={r.employeeId}>
                <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
                  <p className="font-medium text-ink text-sm">{r.employeeName}</p>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      Tổng điểm: <span className="font-mono tabular-nums text-ink font-semibold">{r.totalPoints}</span>/100
                    </span>
                    <span className={cn("status-badge", badge.cls)}>Điểm tuần {r.weekGrade} — {badge.label}</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {METRICS.map((m) => {
                    const cell = r.metrics[m];
                    const p = pct(cell.actual, cell.target);
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() =>
                          setSelected({ employeeId: r.employeeId, employeeName: r.employeeName, metric: m, actual: cell.actual, target: cell.target })
                        }
                        title="Bấm để xem danh sách chi tiết"
                        className="glass-card border border-white/5 bg-white/[0.02] px-3.5 py-3 rounded-xl text-left hover:border-amber-500/40 hover:bg-white/[0.04] transition-all cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-xs text-muted-foreground truncate" title={METRIC_NOTE[m]}>
                            {METRIC_LABEL[m]}
                          </span>
                          <span className="text-xs font-mono tabular-nums font-semibold text-ink shrink-0">
                            {cell.actual}/{cell.target}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/10 overflow-hidden mb-1">
                          <div className={cn("bar-grow h-full rounded-full", barColor(p))} style={{ width: `${Math.min(p, 100)}%` }} />
                        </div>
                        <p className="text-[11px] text-muted2 text-right">
                          Trọng số {cell.weight} · Điểm <span className="font-mono">{cell.point}</span>
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {selected && <MetricDetailModal selected={selected} weekStartISO={weekStartISO} onClose={() => setSelected(null)} />}
    </div>
  );
}

// ---------------- Nhập kết quả (2 mục nhập tay) ----------------

const emptyForm = () => ({
  entryDate: toISODate(new Date()),
  customerName: "",
  address: "",
  nationality: "",
  scale: "",
  contactName: "",
  contactPhone: "",
  need: "",
  workDone: "",
  nextAction: "",
  nextActionAt: "",
  content: "",
  productInterest: "",
});

/** Các mục bắt buộc còn trống ở form (khớp lib/week-plan-entry.ts phía server). */
function missingFormFields(f: ReturnType<typeof emptyForm>): string[] {
  const checks: [string, string][] = [
    ["tên công ty", f.customerName],
    ["địa chỉ", f.address],
    ["quốc tịch", f.nationality],
    ["quy mô", f.scale],
    ["người liên hệ", f.contactName],
    ["số điện thoại", f.contactPhone],
    ["nhu cầu", f.need],
    ["việc đã làm", f.workDone],
    ["hành động tiếp theo", f.nextAction],
    ["ngày hẹn nhắc", f.nextActionAt],
  ];
  return checks.filter(([, v]) => !v.trim()).map(([l]) => l);
}

function ResultEntrySection({
  weekStart,
  weekStartISO,
  isAdmin,
  entryLock,
  employees,
  entryEmployeeId,
  onEmployeeChange,
  onChanged,
}: {
  weekStart: Date;
  weekStartISO: string;
  isAdmin: boolean;
  entryLock?: EntryLock;
  employees: Employee[];
  entryEmployeeId: string;
  onEmployeeChange: (id: string) => void;
  onChanged: () => void;
}) {
  const [metric, setMetric] = useState<Metric>("NEW_CONTACT");
  const [showForm, setShowForm] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [form, setForm] = useState(emptyForm());
  // Đang sửa dòng nào (null = thêm dòng mới).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Quá hạn nhập (hết thứ Hai tuần kế tiếp): NVKD bị khoá, chỉ Quản trị viên nhập bổ sung được.
  const lockedForUser = !!entryLock?.locked && !isAdmin;
  const deadlineText = entryLock ? formatDateVN(entryLock.deadlineDay) : "";

  const enabled = !!entryEmployeeId;
  const { data, isLoading } = useQuery({
    queryKey: ["week-plan-results", weekStartISO, metric, entryEmployeeId],
    queryFn: async () => {
      const params = new URLSearchParams({ weekStart: weekStartISO, metric, employeeId: entryEmployeeId });
      const res = await fetch(`/api/week-plan/results?${params.toString()}`);
      if (!res.ok) throw new Error("Không tải được danh sách kết quả");
      return res.json() as Promise<{ entries: ResultEntry[] }>;
    },
    enabled,
  });
  const queryClient = useQueryClient();

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ["week-plan-results"] });
    onChanged();
  }

  async function handleAdd() {
    setError(null);
    const miss = missingFormFields(form);
    if (miss.length) {
      setError(`Chưa đủ thông tin: thiếu ${miss.join(", ")}`);
      return;
    }
    setSaving(true);
    const res = await fetch(editingId ? `/api/week-plan/results/${editingId}` : "/api/week-plan/results", {
      method: editingId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        weekStart: weekStartISO,
        metric,
        entryDate: form.entryDate,
        customerName: form.customerName,
        address: form.address || null,
        content: form.content || null,
        productInterest: form.productInterest || null,
        nationality: form.nationality || null,
        scale: form.scale || null,
        contactName: form.contactName || null,
        contactPhone: form.contactPhone || null,
        need: form.need || null,
        workDone: form.workDone || null,
        nextAction: form.nextAction || null,
        nextActionAt: form.nextActionAt || null,
        employeeId: isAdmin ? entryEmployeeId : undefined,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json.error ?? "Không lưu được");
    } else {
      setForm(emptyForm());
      setEditingId(null);
      setShowForm(false);
      invalidate();
    }
    setSaving(false);
  }

  function startEdit(e: ResultEntry) {
    setError(null);
    setShowUpload(false);
    setEditingId(e.id);
    setForm({
      entryDate: e.entryDate.slice(0, 10),
      customerName: e.customerName,
      address: e.address ?? "",
      nationality: e.nationality ?? "",
      scale: e.scale ?? "",
      contactName: e.contactName ?? "",
      contactPhone: e.contactPhone ?? "",
      need: e.need ?? "",
      workDone: e.workDone ?? "",
      nextAction: e.nextAction ?? "",
      nextActionAt: e.nextActionAt ? e.nextActionAt.slice(0, 10) : "",
      content: e.content ?? "",
      productInterest: e.productInterest ?? "",
    });
    setShowForm(true);
  }

  function cancelForm() {
    setForm(emptyForm());
    setEditingId(null);
    setShowForm(false);
    setError(null);
  }

  async function handleDelete(id: string) {
    setError(null);
    const res = await fetch(`/api/week-plan/results/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setError(json.error ?? "Không xoá được");
      return;
    }
    invalidate();
  }

  return (
    <div className="glass-card border border-white/10 p-5 rounded-2xl shadow-[0_4px_24px_rgba(0,0,0,0.3)]">
      <div className="flex items-center justify-between flex-wrap gap-3 mb-3">
        <h2 className="font-semibold text-ink text-sm tracking-wide">Nhập kết quả — Khách hàng đã liên hệ / gặp</h2>
        {isAdmin && employees.length > 0 && (
          <select
            value={entryEmployeeId}
            onChange={(e) => onEmployeeChange(e.target.value)}
            className="text-sm bg-card text-ink rounded-md border border-gray-200 py-1.5 px-2"
          >
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex items-center gap-1.5 mb-4 flex-wrap">
        {MANUAL_METRICS.map((m) => (
          <button
            key={m}
            onClick={() => setMetric(m)}
            className={cn(
              "rounded-full px-3 py-1.5 text-xs font-medium",
              metric === m ? "bg-amber-500/10 text-amber-500 ring-1 ring-inset ring-amber-500/30" : "text-muted-foreground hover:bg-gray-50"
            )}
          >
            {METRIC_LABEL[m]}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted2 mb-4 flex items-start gap-1.5">
        <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
        {METRIC_NOTE[metric]}
      </p>

      {entryLock && (
        <p
          className={cn(
            "mb-3 rounded-lg border px-3 py-2 text-xs",
            entryLock.locked
              ? "border-brandRed-600/40 bg-brandRed-600/10 text-alert"
              : "border-amber-500/30 bg-amber-500/10 text-amber-400"
          )}
        >
          {entryLock.locked
            ? isAdmin
              ? `Tuần này đã quá hạn nhập của NVKD (hạn chót hết ngày ${deadlineText}) — chỉ Quản trị viên nhập bổ sung được, bạn vẫn nhập được.`
              : `Tuần này đã khoá nhập liệu (hạn chót hết ngày ${deadlineText}). Cần bổ sung, vui lòng liên hệ Quản trị viên.`
            : `Hạn chót nhập kết quả tuần này: hết ngày ${deadlineText} (thứ Hai của tuần kế tiếp). Sau hạn, chỉ Quản trị viên nhập bổ sung được.`}
        </p>
      )}

      <div className="flex items-center gap-2 mb-3">
        <button
          onClick={() => { if (showForm && !editingId) { cancelForm(); } else { setForm(emptyForm()); setEditingId(null); setShowForm(true); } setShowUpload(false); }}
          disabled={lockedForUser}
          className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs font-semibold text-ink hover:bg-white/[0.08] transition-all disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" /> Thêm dòng
        </button>
        <button
          onClick={() => { setShowUpload((v) => !v); setShowForm(false); }}
          disabled={lockedForUser}
          className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs font-semibold text-ink hover:bg-white/[0.08] transition-all disabled:cursor-not-allowed disabled:opacity-40"
        >
          <UploadCloud className="h-3.5 w-3.5" /> Tải Excel lên
        </button>
      </div>
      {error && !showForm && <p className="mb-3 text-xs text-alert">{error}</p>}

      {showForm && (
        <div className="rounded-md border border-gray-200 bg-gray-50 p-3 mb-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {editingId && <p className="text-xs font-semibold text-amber-400 sm:col-span-2">Đang sửa dòng đã lưu — chỉnh xong bấm “Lưu thay đổi”.</p>}
          {error && <p className="text-xs text-alert sm:col-span-2">{error}</p>}
          <label className="text-xs text-muted-foreground flex flex-col gap-1">
            Ngày
            <input type="date" value={form.entryDate} onChange={(e) => setForm((f) => ({ ...f, entryDate: e.target.value }))} className="input" />
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">
            Khách hàng (tên công ty) *
            <input value={form.customerName} onChange={(e) => setForm((f) => ({ ...f, customerName: e.target.value }))} className="input" />
          </label>
          <p className="text-xs text-amber-400 sm:col-span-2">Điền đủ các mục có dấu * thì dòng mới được tính vào kế hoạch tuần.</p>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">
            Địa chỉ *
            <input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} className="input" />
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">
            Quốc tịch *
            <select value={form.nationality} onChange={(e) => setForm((f) => ({ ...f, nationality: e.target.value }))} className="input">
              <option value="">— Chọn —</option>
              {NATIONALITIES.map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">
            Quy mô *
            <select value={form.scale} onChange={(e) => setForm((f) => ({ ...f, scale: e.target.value }))} className="input">
              <option value="">— Chọn —</option>
              {SCALE_KEYS.map((k) => (
                <option key={k} value={k}>{SCALE_LABEL[k]}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">
            Người liên hệ *
            <input value={form.contactName} onChange={(e) => setForm((f) => ({ ...f, contactName: e.target.value }))} placeholder="VD: Chị Lan - Phụ trách mua hàng" className="input" />
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">
            Số điện thoại *
            <input value={form.contactPhone} onChange={(e) => setForm((f) => ({ ...f, contactPhone: e.target.value }))} placeholder="0912 345 678" inputMode="tel" className="input" />
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1 sm:col-span-2">
            Nhu cầu *
            <input value={form.need} onChange={(e) => setForm((f) => ({ ...f, need: e.target.value }))} placeholder="Khách cần gì, số lượng, khi nào" className="input" />
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1 sm:col-span-2">
            Việc đã làm *
            <input value={form.workDone} onChange={(e) => setForm((f) => ({ ...f, workDone: e.target.value }))} placeholder="VD: Gọi điện giới thiệu, gửi catalogue qua Zalo" className="input" />
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">
            Hành động tiếp theo *
            <input value={form.nextAction} onChange={(e) => setForm((f) => ({ ...f, nextAction: e.target.value }))} placeholder="VD: Gửi báo giá, hẹn gặp trực tiếp" className="input" />
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">
            Ngày hẹn nhắc * (app nhắc đúng ngày)
            <input type="date" value={form.nextActionAt} min={form.entryDate} onChange={(e) => setForm((f) => ({ ...f, nextActionAt: e.target.value }))} className="input" />
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">
            Sản phẩm quan tâm
            <input value={form.productInterest} onChange={(e) => setForm((f) => ({ ...f, productInterest: e.target.value }))} className="input" />
          </label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">
            Ghi chú thêm
            <input value={form.content} onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))} className="input" />
          </label>
          <button
            onClick={handleAdd}
            disabled={saving}
            className="rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-amber-foreground hover:bg-amber-400 disabled:opacity-50 sm:col-span-2 w-fit"
          >
            {editingId ? "Lưu thay đổi" : "Lưu dòng này"}
          </button>
          {editingId && (
            <button type="button" onClick={cancelForm} className="rounded-md border border-white/10 px-3 py-1.5 text-xs font-semibold text-ink2 hover:bg-white/5 sm:col-span-2 w-fit">
              Huỷ
            </button>
          )}
        </div>
      )}

      {showUpload && (
        <UploadPanel
          isAdmin={isAdmin}
          employees={employees}
          defaultEmployeeId={entryEmployeeId}
          onDone={() => { setShowUpload(false); invalidate(); }}
        />
      )}

      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="font-medium px-2 py-1.5">Ngày</th>
              <th className="font-medium px-2 py-1.5">Khách hàng</th>
              <th className="font-medium px-2 py-1.5">Địa chỉ</th>
              <th className="font-medium px-2 py-1.5">Liên hệ</th>
              <th className="font-medium px-2 py-1.5">Nhu cầu / Đã làm</th>
              <th className="font-medium px-2 py-1.5">Tiếp theo</th>
              <th className="font-medium px-2 py-1.5">Tính</th>
              <th className="font-medium px-2 py-1.5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {isLoading && (
              <tr>
                <td colSpan={9} className="px-2 py-4 text-center text-muted-foreground">Đang tải...</td>
              </tr>
            )}
            {!isLoading && (data?.entries.length ?? 0) === 0 && (
              <tr>
                <td colSpan={9} className="px-2 py-4 text-center text-muted-foreground">Chưa có dòng nào trong tuần này.</td>
              </tr>
            )}
            {data?.entries.map((e) => (
              <tr key={e.id}>
                <td className="px-2 py-1.5 text-ink2 whitespace-nowrap">{formatDateVN(e.entryDate)}</td>
                <td className="px-2 py-1.5 text-ink font-medium">{e.customerName}</td>
                <td className="px-2 py-1.5 text-muted-foreground">{e.address ?? "—"}</td>
                <td className="px-2 py-1.5 text-muted-foreground">{e.contactInfo ?? "—"}</td>
                <td className="px-2 py-1.5 text-muted-foreground">
                  {[e.need, e.workDone, e.content, e.productInterest ? `Quan tâm: ${e.productInterest}` : null].filter(Boolean).join(" · ") || "—"}
                </td>
                <td className="px-2 py-1.5 text-muted-foreground">
                  {e.nextAction ? `${e.nextAction}${e.nextActionAt ? ` (hẹn ${formatDateVN(e.nextActionAt)})` : ""}` : "—"}
                </td>
                <td className="px-2 py-1.5 whitespace-nowrap">
                  {e.status === "EXISTING" ? (
                    <span className="text-alert" title={`Khách đã mua hàng của công ty${e.lastOrderCustomer ? ` (${e.lastOrderCustomer})` : ""}${e.lastOrderDate ? `, đơn gần nhất ${formatDateVN(e.lastOrderDate)}` : ""}. Chỉ tính khách chưa từng mua hoặc ngừng mua từ 1 năm.`}>
                      Khách cũ — không tính{e.lastOrderDate ? ` (mua ${formatDateVN(e.lastOrderDate)})` : ""}
                    </span>
                  ) : e.status === "NO_TRIP" ? (
                    <span className="text-amber-400" title="KH mới hẹn gặp được chỉ tính khi NVKD đã đi gặp khách: có điểm dừng của Đăng ký đi công tác đã duyệt (đã nộp báo cáo) khớp tên công ty, ngày đi từ ngày ghi nhận. Có đăng ký được duyệt thì dòng tự được tính.">
                      Chưa có đăng ký công tác được duyệt
                    </span>
                  ) : e.status === "DUPLICATE" ? (
                    <span className="text-amber-400" title="Mỗi khách chỉ tính 1 lần/tháng, cho người ghi trước">Trùng khách{e.firstDate ? ` (${e.firstEmployeeName ? `${e.firstEmployeeName} ` : ""}đã ghi ${formatDateVN(e.firstDate)})` : ""}</span>
                  ) : e.missing && e.missing.length > 0 ? (
                    <span className="text-alert" title={`Thiếu: ${e.missing.join(", ")}`}>Chưa đủ ({e.missing.length})</span>
                  ) : (
                    <span className="text-emerald-300">Đã tính</span>
                  )}
                </td>
                <td className="px-2 py-1.5 text-right">
                  {!lockedForUser && (
                    <div className="flex items-center justify-end gap-2.5">
                      <button onClick={() => startEdit(e)} title="Sửa / bổ sung thông tin" className="text-muted2 hover:text-amber-400">
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button onClick={() => handleDelete(e.id)} title="Xoá" className="text-muted2 hover:text-alert">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function UploadPanel({
  isAdmin,
  employees,
  defaultEmployeeId,
  onDone,
}: {
  isAdmin: boolean;
  employees: Employee[];
  defaultEmployeeId: string;
  onDone: () => void;
}) {
  const [employeeId, setEmployeeId] = useState(defaultEmployeeId);
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ createdCount: number; incompleteCount?: number; duplicateCount?: number; defaultedMetricCount?: number; swappedDateCount?: number; errorCount: number; errors: { rowNumber: number; message: string }[] } | null>(null);

  useEffect(() => setEmployeeId(defaultEmployeeId), [defaultEmployeeId]);

  async function handleUpload() {
    if (!file) return;
    setLoading(true);
    setResult(null);
    const formData = new FormData();
    formData.append("file", file);
    if (isAdmin) formData.append("employeeId", employeeId);
    const res = await fetch("/api/week-plan/results/import", { method: "POST", body: formData });
    const json = await res.json().catch(() => ({}));
    setLoading(false);
    if (res.ok) {
      setResult(json);
      onDone();
    } else {
      setResult({ createdCount: 0, errorCount: 1, errors: [{ rowNumber: 0, message: json.error ?? "Tải file thất bại" }] });
    }
  }

  return (
    <div className="rounded-md border border-gray-200 bg-gray-50 p-3 mb-4 space-y-3">
      <p className="text-xs text-muted-foreground">
        Dùng đúng file mẫu để cột không bị lệch: <a href="/api/week-plan/results/template" className="font-semibold text-amber-400 underline">Tải file Excel mẫu</a>. Các cột tiêu đề màu cam là bắt buộc — từ 26/10/2026 dòng thiếu cột nào vẫn được nhập nhưng chưa tính, bổ sung lại trên app. 1 file có thể chứa cả 2 mục, mỗi dòng tự xếp đúng tuần theo Ngày tháng. (Mục &quot;Khách hàng cũ liên hệ gặp
        thăm hỏi&quot; giờ tính tự động từ Đăng ký đi công tác và trang Chăm sóc khách, không cần nhập ở đây nữa.)
      </p>
      <div className="flex items-center gap-2 flex-wrap">
        {isAdmin && employees.length > 0 && (
          <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className="text-sm bg-card text-ink rounded-md border border-gray-200 py-1.5 px-2">
            {employees.map((e) => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </select>
        )}
        <input type="file" accept=".xlsx,.xls" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-xs text-muted-foreground" />
        <button
          onClick={handleUpload}
          disabled={!file || loading}
          className="rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-amber-foreground hover:bg-amber-400 disabled:opacity-50"
        >
          {loading ? "Đang tải..." : "Tải lên"}
        </button>
      </div>
      {result && (
        <div className="text-xs">
          <p className="text-ink">
            Đã thêm <span className="font-mono">{result.createdCount}</span> dòng
            {result.errorCount > 0 && <span className="text-alert"> — {result.errorCount} dòng lỗi</span>}
          </p>
          {!!result.incompleteCount && (
            <p className="mt-1 text-amber-400">{result.incompleteCount} dòng chưa đủ thông tin nên chưa được tính vào kế hoạch tuần — xem cột “Tính” để biết còn thiếu gì.</p>
          )}
          {!!result.duplicateCount && (
            <p className="mt-1 text-muted2">Bỏ qua {result.duplicateCount} dòng đã có sẵn (tải trùng).</p>
          )}
          {!!result.defaultedMetricCount && (
            <p className="mt-1 text-amber-400">
              {result.defaultedMetricCount} dòng để trống cột &quot;Mục&quot; nên được tính là &quot;KH liên hệ mới&quot; — lần sau
              vui lòng điền đủ cột Mục.
            </p>
          )}
          {!!result.swappedDateCount && (
            <p className="mt-1 text-amber-400">
              Đã tự sửa {result.swappedDateCount} dòng có ngày bị Excel đảo ngày/tháng (vd &quot;3/9&quot; bị đọc thành 9/3) —
              vui lòng xem lại ngày của các dòng vừa thêm.
            </p>
          )}
          {result.errors.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-alert">
              {result.errors.slice(0, 10).map((e, i) => (
                <li key={i}>Dòng {e.rowNumber}: {e.message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
