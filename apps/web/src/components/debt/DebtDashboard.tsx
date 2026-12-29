"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cn, formatCurrencyVND, formatDateVN, toDateInputValueVN } from "@/lib/utils";
import { normalizeVN } from "@/lib/text-normalize";
import { normalizeCustomerCode } from "@/lib/debt-customer-match";
import { computeDebtStatus, remainingAmount, overdueDays, mondayOfWeek, DEBT_STATUS_LABEL, DebtStatus } from "@/lib/debt-status";
import { reminderMilestoneFor, DEBT_REMINDER_MILESTONE_LABEL, DebtReminderMilestone } from "@/lib/debt-reminder";
import { DebtStatusBadge } from "./DebtStatusBadge";
import { UxTabs } from "@/components/ux/UxTabs";
import { toast } from "@/components/ux/toast";
import { confirmDialog } from "@/components/ux/confirm";
import { Skeleton, EmptyState } from "@/components/ux/states";
import { DebtPaymentsImportWizard } from "./DebtPaymentsImportWizard";
import { PaymentSheetSync } from "./PaymentSheetSync";
import { ManualPaymentModal, type ManualPaymentInvoice } from "./ManualPaymentModal";
import { DebtUnmatchedPaymentsPanel } from "./DebtUnmatchedPaymentsPanel";
import { DebtFollowUpPanel } from "./DebtFollowUpPanel";
import { EmployeeFilterSelect } from "@/components/shared/EmployeeFilterSelect";
import { FilterInput, SortableTh, toggleSort, type SortState } from "@/components/shared/SortableFilterableTable";
import { UploadCloud, ChevronLeft, ChevronRight, X, CheckCircle2, Banknote, Mail, Send, CalendarClock, FileSpreadsheet, Trash2 } from "lucide-react";

interface InvoiceRow {
  id: string;
  customerCode: string;
  customerName: string;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  originalAmount: string;
  paidAmount: string;
  expectedPaymentDate: string | null;
  pendingExpectedDate: string | null;
  lastPaymentDate: string | null;
  source: string;
  salesEmployee: { id: string; name: string } | null;
}
interface EmployeeOption {
  id: string;
  name: string;
  role: "ADMIN" | "SALES";
  active: boolean;
  amisEmployeeCode: string | null;
}
interface SummaryResponse {
  totalOriginal: number;
  totalPaid: number;
  totalDebt: number;
  overdueDebt: number;
  badDebt: number;
  separateBadDebt: number;
  noDueDebt: number;
  overdueRate: number;
  badDebtRate: number;
  perEmployee: { employeeId: string; employeeName: string; totalDebt: number; overdueDebt: number; badDebt: number }[] | null;
  weeklyPlan: { weekIndex: number; start: string; end: string; planned: number; plannedOriginal: number; earlyDeducted: number; carried: number; lines: WeekPlanLineView[]; collected: number; early: number; outsidePlan: number; received: number; rate: number | null }[];
  monthlyPlan: { planned: number; collected: number; early: number; outsidePlan: number; rate: number | null; totalReceived: number };
}

/** Một hoá đơn trong kế hoạch của 1 tuần (cộng các dòng = kế hoạch tuần trên thẻ). */
interface WeekPlanLineView {
  id?: string;
  kind: "planned" | "carried";
  fromWeek: number;
  amount: number;
  earlyDeducted: number;
  customerCode?: string;
  invoiceNumber?: string | null;
  originalAmount?: number;
}

type SortField = "dueDate" | "remaining";
type DebtTab = "debt" | "plan" | "import";
const PAGE_SIZE = 10;

/** Số tuần trượt kế hoạch (0 = chưa trượt): còn nợ mà ngày dự kiến đã qua trước thứ 2 tuần này. */
function slippedWeeksOf(expected: string | null, paid: boolean): number {
  if (!expected || paid) return 0;
  const thisMonday = mondayOfWeek(new Date());
  const exp = new Date(expected);
  if (exp >= thisMonday) return 0;
  return Math.max(1, Math.round((thisMonday.getTime() - mondayOfWeek(exp).getTime()) / (7 * 86400000)));
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

export function DebtDashboard({ isAdmin, canEditTerm }: { isAdmin: boolean; canEditTerm: boolean }) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<DebtTab>("debt");
  // "NO_SCHEDULE" = còn nợ nhưng NVKD chưa điền ngày dự kiến thanh toán (chưa có lịch thanh toán).
  const [status, setStatus] = useState<DebtStatus | "NO_SCHEDULE" | "SLIPPED" | "">("");
  // Lọc theo tháng chứng từ ("YYYY-MM", rỗng = tất cả) — lọc theo invoiceDate, không phải hạn
  // thanh toán (bảng vốn sort theo hạn nên hoá đơn mới up dễ bị đẩy xuống cuối trang, khó tìm).
  const [invoiceMonthFilter, setInvoiceMonthFilter] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [nvkdFilter, setNvkdFilter] = useState("");
  const [filterCustomer, setFilterCustomer] = useState("");
  const [sort, setSort] = useState<SortState<SortField>>({ field: "dueDate", dir: "asc" });
  const [page, setPage] = useState(1);
  const [showPaymentsWizard, setShowPaymentsWizard] = useState(false);
  const [expandedWeek, setExpandedWeek] = useState<number | null>(null);
  const [paymentInvoice, setPaymentInvoice] = useState<ManualPaymentInvoice | null>(null);
  const setToast = (message: string) => toast(message);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingBaseline, setUploadingBaseline] = useState(false);
  const [uploadingNewInvoices, setUploadingNewInvoices] = useState(false);
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const baselineInputRef = useRef<HTMLInputElement>(null);
  const newInvoicesInputRef = useRef<HTMLInputElement>(null);

  const fetchInvoices = (empId: string) => async () => {
    const params = new URLSearchParams();
    if (empId) params.set("employeeId", empId);
    const res = await fetch(`/api/debt?${params.toString()}`);
    if (!res.ok) throw new Error("Không tải được danh sách công nợ");
    return (await res.json()) as { invoices: InvoiceRow[] };
  };
  const fetchSummary = (empId: string, opts?: { asOfDate?: string; year?: number; month?: number }) => async () => {
    const params = new URLSearchParams();
    if (empId) params.set("employeeId", empId);
    if (opts?.asOfDate) params.set("asOfDate", opts.asOfDate);
    if (opts?.year) params.set("year", String(opts.year));
    if (opts?.month) params.set("month", String(opts.month));
    const res = await fetch(`/api/debt/summary?${params.toString()}`);
    if (!res.ok) throw new Error("Không tải được tổng kết công nợ");
    return (await res.json()) as SummaryResponse;
  };

  // "Xem công nợ tại ngày" — rỗng = xem hiện tại (mặc định). Chỉ ảnh hưởng khối tổng quan (5 thẻ +
  // công nợ theo NVKD), KHÔNG ảnh hưởng khối "Kế hoạch thu" bên dưới (có bộ lọc tháng riêng).
  const [asOfDate, setAsOfDate] = useState("");
  const { data, isLoading } = useQuery({ queryKey: ["debt-invoices", employeeId], queryFn: fetchInvoices(employeeId) });
  const { data: summary } = useQuery({
    queryKey: ["debt-summary", employeeId, asOfDate],
    queryFn: fetchSummary(employeeId, { asOfDate: asOfDate || undefined }),
  });

  // Khối "Kế hoạch thu hồi công nợ" có bộ lọc riêng (Cả phòng / từng nhân viên + THÁNG xem) — mặc
  // định theo bộ lọc "Xem theo" ở trên + tháng hiện tại, đổi độc lập được.
  const [weekEmployeeId, setWeekEmployeeId] = useState("");
  useEffect(() => setWeekEmployeeId(employeeId), [employeeId]);
  const now = new Date();
  const [planYear, setPlanYear] = useState(now.getFullYear());
  const [planMonth, setPlanMonth] = useState(now.getMonth() + 1);
  const { data: weekSummary } = useQuery({
    queryKey: ["debt-summary", weekEmployeeId, planYear, planMonth],
    queryFn: fetchSummary(weekEmployeeId, { year: planYear, month: planMonth }),
  });
  const { data: weekData } = useQuery({ queryKey: ["debt-invoices", weekEmployeeId], queryFn: fetchInvoices(weekEmployeeId) });

  // Cùng queryKey với EmployeeFilterSelect (dùng chung cache react-query) — cần danh sách nhân
  // viên đầy đủ ở đây để dựng dropdown "gán lại NVKD" cho từng dòng hoá đơn.
  const { data: usersData } = useQuery({
    queryKey: ["admin-users-filter"],
    queryFn: async () => {
      const res = await fetch("/api/admin/users");
      if (!res.ok) throw new Error("Không tải được danh sách nhân viên");
      return res.json() as Promise<{ users: EmployeeOption[] }>;
    },
    enabled: isAdmin,
  });
  const assignableEmployees = (usersData?.users ?? []).filter((u) => u.active && u.amisEmployeeCode);

  // Cùng queryKey với CustomersPanel (dùng chung cache) — chỉ để biết khách nào chưa có email nhận thư
  // nhắc, disable nút "Gửi ngay" + báo lý do thay vì để bấm rồi mới biết.
  const { data: customersData } = useQuery({
    queryKey: ["customers"],
    queryFn: async () => {
      const res = await fetch("/api/customers");
      if (!res.ok) throw new Error("Không tải được danh sách khách hàng");
      return res.json() as Promise<{ customers: { customerCode: string; email: string | null }[] }>;
    },
  });
  const customerEmailByCode = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const c of customersData?.customers ?? []) map.set(normalizeCustomerCode(c.customerCode), c.email);
    return map;
  }, [customersData]);

  const pendingRows = (data?.invoices ?? []).filter((r) => r.pendingExpectedDate);

  async function handleImport(kind: "baseline" | "new-invoices", file: File) {
    const setUploading = kind === "baseline" ? setUploadingBaseline : setUploadingNewInvoices;
    setUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(`/api/debt/import/${kind}`, { method: "POST", body: formData });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Import thất bại");
      setToast(
        `${kind === "baseline" ? "Công nợ gốc" : "Hoá đơn mới"}: tạo mới ${json.createdCount}, cập nhật ${json.updatedCount}` +
          (json.errorCount > 0 ? `, lỗi ${json.errorCount} dòng` : "")
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["debt-invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["debt-summary"] }),
      ]);
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Có lỗi xảy ra");
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteInvoice(row: InvoiceRow) {
    if (!(await confirmDialog(`Xoá hoá đơn ${row.invoiceNumber ?? "—"} của ${row.customerName}? Dùng cho hoá đơn không thuộc phòng. Không hoàn tác được.`, { danger: true }))) return;
    setUploadError(null);
    const res = await fetch(`/api/debt/${row.id}`, { method: "DELETE" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setUploadError(json.error ?? "Không xoá được hoá đơn");
      return;
    }
    setToast(`Đã xoá hoá đơn ${row.invoiceNumber ?? ""} của ${row.customerName}`);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["debt-invoices"] }),
      queryClient.invalidateQueries({ queryKey: ["debt-summary"] }),
    ]);
  }

  async function handleExpectedDateChange(invoiceId: string, value: string) {
    try {
      const res = await fetch(`/api/debt/${invoiceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedPaymentDate: value || null }),
      });
      if (!res.ok) throw new Error();
      const { invoice } = await res.json();
      if (invoice?.pendingExpectedDate) setToast("Ngày hẹn sau tháng đến hạn: đã gửi chờ quản trị hệ thống duyệt");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["debt-invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["debt-summary"] }),
      ]);
    } catch {
      setUploadError("Không lưu được ngày dự kiến thanh toán");
    }
  }

  async function handleReviewExpectedDate(invoiceId: string, approve: boolean) {
    try {
      const res = await fetch(`/api/debt/${invoiceId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approve }),
      });
      if (!res.ok) throw new Error();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["debt-invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["debt-summary"] }),
      ]);
    } catch {
      setUploadError("Không duyệt được ngày hẹn");
    }
  }

  // expectedPaymentDate luôn phải gửi kèm (schema PATCH bắt buộc) — giữ nguyên giá trị hiện tại
  // của hoá đơn khi admin chỉ đang sửa hạn thanh toán hoặc gán lại NVKD, tránh vô tình xoá mất.
  async function handleAdminInvoiceEdit(row: InvoiceRow, patch: { dueDate?: string | null; salesEmployeeId?: string | null }) {
    try {
      const res = await fetch(`/api/debt/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedPaymentDate: toDateInputValueVN(row.expectedPaymentDate) || null, ...patch }),
      });
      if (!res.ok) throw new Error();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["debt-invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["debt-summary"] }),
      ]);
    } catch {
      setUploadError("Không lưu được thay đổi hoá đơn");
    }
  }

  // "Gửi ngay": worker vẫn tự kiểm tra DEBT_REMINDER_ENABLED + chống gửi trùng, nên kết quả có thể là
  // 0 thư — thông báo rõ lý do cho người bấm, không im lặng.
  async function handleSendReminder(row: InvoiceRow, milestone: DebtReminderMilestone) {
    setBusyRow(row.id);
    setUploadError(null);
    try {
      const res = await fetch("/api/debt/reminders/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerCode: row.customerCode, milestone }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gửi thư nhắc thất bại");
      if (json.skippedReason) {
        setUploadError(`Chưa gửi được thư nhắc: ${json.skippedReason}.`);
      } else if (json.sent > 0) {
        setToast(`Đã gửi ${json.sent} thư nhắc (${DEBT_REMINDER_MILESTONE_LABEL[milestone]}) cho ${row.customerName}`);
      } else if (json.skippedNoEmail > 0) {
        setUploadError("Khách hàng chưa có email hợp lệ — điền ở trang Khách hàng.");
      } else {
        setUploadError("Không gửi thêm thư nào: thư mốc này đã được gửi trước đó, hoặc hoá đơn không còn ở mốc nhắc.");
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["debt-invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["debt-reminders"] }),
      ]);
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Có lỗi xảy ra");
    } finally {
      setBusyRow(null);
    }
  }

  function withStatus(invoices: InvoiceRow[]) {
    return invoices.map((inv) => {
      const original = Number(inv.originalAmount);
      const paid = Number(inv.paidAmount);
      const remaining = remainingAmount(original, paid);
      const debtStatus = computeDebtStatus({ dueDate: inv.dueDate, originalAmount: original, paidAmount: paid });
      const daysOverdue = debtStatus === "PAID" ? null : overdueDays(inv.dueDate);
      // Dùng chung 1 định nghĩa mốc với server (lib/debt-reminder.ts), không tính lại tay.
      const reminderMilestone = reminderMilestoneFor({ dueDate: inv.dueDate, originalAmount: original, paidAmount: paid });
      // Trượt kế hoạch: còn nợ mà ngày dự kiến thanh toán đã qua trước thứ 2 tuần này (cùng định nghĩa bảng "Cần thu tuần này").
      const slippedWeeks = slippedWeeksOf(inv.expectedPaymentDate, debtStatus === "PAID");
      return { ...inv, remaining, debtStatus, daysOverdue, reminderMilestone, slippedWeeks };
    });
  }
  const rowsWithStatus = useMemo(() => withStatus(data?.invoices ?? []), [data]);
  const weekRows = useMemo(() => withStatus(weekData?.invoices ?? []), [weekData]);

  const visibleRows = useMemo(() => {
    let list = rowsWithStatus;
    if (status === "NO_SCHEDULE") list = list.filter((r) => r.debtStatus !== "PAID" && !r.expectedPaymentDate);
    else if (status === "SLIPPED") list = list.filter((r) => r.slippedWeeks > 0);
    else if (status) list = list.filter((r) => r.debtStatus === status);
    if (nvkdFilter) list = list.filter((r) => r.salesEmployee?.id === nvkdFilter);
    if (invoiceMonthFilter) {
      list = list.filter((r) => r.invoiceDate && toDateInputValueVN(r.invoiceDate).slice(0, 7) === invoiceMonthFilter);
    }
    if (filterCustomer.trim()) {
      const q = normalizeVN(filterCustomer);
      list = list.filter(
        (r) =>
          normalizeVN(r.customerName).includes(q) ||
          normalizeVN(r.customerCode).includes(q) ||
          normalizeVN(r.invoiceNumber ?? "").includes(q),
      );
    }
    if (sort.field) {
      const dir = sort.dir === "asc" ? 1 : -1;
      const valueOf = (r: (typeof list)[number]): number | null =>
        sort.field === "remaining" ? r.remaining : r.dueDate ? new Date(r.dueDate).getTime() : null;
      list = [...list].sort((a, b) => {
        // Hoá đơn đã thanh toán luôn xuống cuối bảng, không phụ thuộc cột/chiều sắp xếp — để
        // không che mất các hoá đơn còn nợ thật sự cần chú ý (đúng cách xử lý null-date ở
        // OrderTable, áp dụng tương tự cho "đã xong việc").
        if (a.debtStatus === "PAID" && b.debtStatus !== "PAID") return 1;
        if (b.debtStatus === "PAID" && a.debtStatus !== "PAID") return -1;
        const av = valueOf(a);
        const bv = valueOf(b);
        if (av === null && bv === null) return 0;
        if (av === null) return 1;
        if (bv === null) return -1;
        return (av - bv) * dir;
      });
    }
    return list;
  }, [rowsWithStatus, status, nvkdFilter, invoiceMonthFilter, filterCustomer, sort]);

  const nvkdOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of rowsWithStatus) {
      if (r.salesEmployee) map.set(r.salesEmployee.id, r.salesEmployee.name);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1], "vi"));
  }, [rowsWithStatus]);

  // Tổng tiền của TOÀN BỘ hoá đơn đang lọc (không chỉ trang đang xem).
  const filteredTotals = useMemo(
    () =>
      visibleRows.reduce(
        (acc, r) => ({ original: acc.original + Number(r.originalAmount), remaining: acc.remaining + r.remaining }),
        { original: 0, remaining: 0 },
      ),
    [visibleRows],
  );

  const totalPages = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedRows = visibleRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [status, nvkdFilter, invoiceMonthFilter, employeeId, filterCustomer, sort]);

  // Bảng kê của tuần đang mở: đúng các hoá đơn tạo nên "kế hoạch" trên thẻ (hẹn đúng tuần + khoản trượt từ tuần trước), nên cộng ra bằng số trên thẻ.
  const expandedWeekLines = useMemo(() => {
    if (expandedWeek === null || !weekSummary) return [];
    const week = weekSummary.weeklyPlan.find((w) => w.weekIndex === expandedWeek);
    if (!week) return [];
    const byId = new Map(weekRows.map((r) => [r.id, r]));
    return week.lines
      .map((l) => ({ ...l, row: l.id ? byId.get(l.id) : undefined }))
      .sort((a, b) => (a.kind === b.kind ? b.amount - a.amount : a.kind === "planned" ? -1 : 1));
  }, [expandedWeek, weekSummary, weekRows]);

  function handleSort(field: SortField) {
    setSort((prev) => toggleSort(prev, field));
  }

  return (
    <div className="space-y-6">
      {uploadError && (
        <div className="rounded-xl border border-brandRed-500/30 bg-brandRed-500/10 text-alert text-sm px-4 py-3 flex items-center justify-between shadow-[0_0_15px_rgba(200,16,46,0.15)]">
          <span>{uploadError}</span>
          <button onClick={() => setUploadError(null)} className="p-1 hover:bg-white/10 rounded-lg">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5">
        {isAdmin && (
          <div className="flex items-center gap-2.5">
            <span className="text-xs uppercase tracking-wider text-muted2 font-medium">Xem theo nhân viên:</span>
            <EmployeeFilterSelect value={employeeId} onChange={setEmployeeId} />
          </div>
        )}
        <div className="flex items-center gap-2.5">
          <span className="text-xs uppercase tracking-wider text-muted2 font-medium flex items-center gap-1.5">
            <CalendarClock className="h-3.5 w-3.5" /> Xem công nợ tại ngày:
          </span>
          <input
            type="date"
            value={asOfDate}
            onChange={(e) => setAsOfDate(e.target.value)}
            className="text-xs bg-card text-ink rounded-lg border border-white/10 py-1.5 px-2 focus:outline-none focus:ring-2 focus:ring-amber-500 font-mono"
          />
          {asOfDate && (
            <button
              type="button"
              onClick={() => setAsOfDate("")}
              className="text-xs text-amber-400 hover:text-amber-300 underline underline-offset-2"
            >
              Về hiện tại
            </button>
          )}
        </div>
      </div>
      {asOfDate && (
        <p className="text-xs text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
          Đang xem công nợ chốt cuối ngày {formatDateVN(asOfDate)} (hoá đơn hạn đúng ngày này mà chưa thu tính là quá hạn) — không phải số liệu hiện tại.
        </p>
      )}

      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="glass-card border border-white/10 p-4 relative overflow-hidden group hover:border-amber-500/30 transition-all">
            <p className="text-xs font-medium text-muted2 tracking-wider uppercase">Tổng công nợ</p>
            <p className="text-2xl font-bold font-mono text-ink mt-2">{formatCurrencyVND(summary.totalDebt)}</p>
            <div className="h-0.5 w-12 bg-white/20 mt-3 group-hover:w-full group-hover:bg-amber-400/50 transition-all duration-300" />
          </div>

          <div className="glass-card border border-brandRed-500/30 bg-brandRed-500/[0.04] p-4 relative overflow-hidden group hover:shadow-[0_0_20px_rgba(200,16,46,0.15)] transition-all">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-alert tracking-wider uppercase">Quá hạn</p>
              <span className="h-2 w-2 rounded-full bg-brandRed-500 shadow-[0_0_6px_#C8102E]" />
            </div>
            <p className="text-2xl font-bold font-mono text-alert mt-2">{formatCurrencyVND(summary.overdueDebt)}</p>
            <p className="text-xs text-muted2 mt-1">{pct(summary.overdueRate)} tổng công nợ</p>
            {summary.separateBadDebt > 0 && (
              <p className="text-xs text-muted2 mt-0.5" title="Nợ xấu của Logistic SC và Sữa TH được theo dõi riêng, không tính vào quá hạn (vẫn nằm trong Nợ xấu)">
                Chưa gồm {formatCurrencyVND(summary.separateBadDebt)} nợ xấu theo dõi riêng
              </p>
            )}
            <div className="h-0.5 w-12 bg-brandRed-500/40 mt-3 group-hover:w-full group-hover:bg-brandRed-500 transition-all duration-300" />
          </div>

          <div className="glass-card border border-brandRed-500/25 bg-brandRed-500/[0.02] p-4 relative overflow-hidden group hover:shadow-[0_0_20px_rgba(200,16,46,0.15)] transition-all">
            <p className="text-xs font-medium text-alert/80 tracking-wider uppercase">Tỉ lệ nợ quá hạn</p>
            <p className="text-2xl font-bold font-mono text-alert mt-2">{pct(summary.overdueRate)}</p>
            {summary.noDueDebt > 0 && (
              <p className="text-xs text-amber-400 mt-1" title="Hoá đơn còn nợ nhưng chưa có hạn thanh toán — không thể tính quá hạn, tỉ lệ thực có thể cao hơn">
                {formatCurrencyVND(summary.noDueDebt)} chưa có hạn
              </p>
            )}
            <div className="h-0.5 w-12 bg-brandRed-500/30 mt-3 group-hover:w-full transition-all duration-300" />
          </div>

          <div className="glass-card border border-brandRed-500/40 bg-brandRed-500/[0.06] p-4 relative overflow-hidden group hover:shadow-[0_0_25px_rgba(200,16,46,0.2)] transition-all">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-alert tracking-wider uppercase">Nợ xấu (&gt;180 ngày)</p>
              <span className="h-2 w-2 rounded-full bg-brandRed-500 animate-ping" />
            </div>
            <p className="text-2xl font-bold font-mono text-alert mt-2">{formatCurrencyVND(summary.badDebt)}</p>
            <p className="text-xs text-muted2 mt-1">{pct(summary.badDebtRate)} tổng công nợ</p>
            <div className="h-0.5 w-12 bg-brandRed-500/50 mt-3 group-hover:w-full group-hover:bg-brandRed-500 transition-all duration-300" />
          </div>
        </div>
      )}

      <UxTabs<DebtTab>
        label="Khu công nợ"
        value={tab}
        onChange={setTab}
        tabs={[["debt", "Công nợ theo NVKD & tra cứu"], ["plan", "Kế hoạch & khoản cần thu"], ...(isAdmin ? [["import", "Nhập dữ liệu"] as [DebtTab, string]] : [])]}
      />

      {tab === "plan" && summary && summary.weeklyPlan.length > 0 && (
        <div className="glass-card border border-white/10 p-5 space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-white/5 pb-3">
            <div>
              <p className="font-semibold text-ink text-sm">
                Kế hoạch thu hồi công nợ tháng {planMonth}/{planYear}
              </p>
              <p className="text-xs text-muted2 mt-0.5">Dựa trên ngày dự kiến thanh toán nhân viên kinh doanh cập nhật</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="month"
                value={`${planYear}-${String(planMonth).padStart(2, "0")}`}
                onChange={(e) => {
                  const [y, m] = e.target.value.split("-").map(Number);
                  if (y && m) {
                    setPlanYear(y);
                    setPlanMonth(m);
                  }
                }}
                aria-label="Chọn tháng xem kế hoạch thu"
                className="text-xs bg-card text-ink rounded-lg border border-white/10 py-1.5 px-2 focus:outline-none focus:ring-2 focus:ring-amber-500 font-mono"
              />
              {isAdmin && (
                <select
                  value={weekEmployeeId}
                  onChange={(e) => setWeekEmployeeId(e.target.value)}
                  aria-label="Lọc kế hoạch thu theo nhân viên"
                  className="text-xs bg-card text-ink rounded-lg border border-white/10 py-1.5 px-2 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  <option value="">Cả phòng</option>
                  {assignableEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name}
                    </option>
                  ))}
                </select>
              )}
              <a
                href={`/api/debt/export/plan?year=${planYear}&month=${planMonth}${weekEmployeeId ? `&employeeId=${weekEmployeeId}` : ""}`}
                className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-400 hover:bg-emerald-500/20 transition-colors"
                title="Xuất Excel kế hoạch thu tháng này (đúng form file gốc)"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" /> Xuất Excel
              </a>
              <div className="text-xs font-mono text-muted2 bg-white/5 px-3 py-1.5 rounded-lg border border-white/5">
                Cả tháng:{" "}
                <span className="text-emerald-400 font-semibold">{formatCurrencyVND(weekSummary?.monthlyPlan.collected ?? 0)}</span> /{" "}
                <span className="text-ink">{formatCurrencyVND(weekSummary?.monthlyPlan.planned ?? 0)}</span>
                {weekSummary?.monthlyPlan.rate != null && (
                  <span className={cn("ml-2 font-semibold", weekSummary.monthlyPlan.rate >= 1 ? "text-emerald-400" : "text-alert")}>
                    ({pct(weekSummary.monthlyPlan.rate)} thực hiện)
                  </span>
                )}
              </div>
              <div
                className="text-xs font-mono text-muted2 bg-white/5 px-3 py-1.5 rounded-lg border border-white/5"
                title="Tiền hoá đơn hẹn thu các tuần sau nhưng khách đã trả sớm — đã tính trong 'Cả tháng'"
              >
                Về sớm: <span className="text-ink font-semibold">{formatCurrencyVND(weekSummary?.monthlyPlan.early ?? 0)}</span>
              </div>
              <div
                className="text-xs font-mono text-muted2 bg-white/5 px-3 py-1.5 rounded-lg border border-white/5"
                title="Tiền về của hoá đơn không hẹn thu trong tháng này — không tính vào 'Cả tháng'"
              >
                Ngoài kế hoạch: <span className="text-ink font-semibold">{formatCurrencyVND(weekSummary?.monthlyPlan.outsidePlan ?? 0)}</span>
              </div>
              <div
                className="text-xs font-mono text-muted2 bg-white/5 px-3 py-1.5 rounded-lg border border-white/5"
                title="Tổng toàn bộ tiền về trong tháng (kể cả khoản chưa khớp hoá đơn) — khác với số 'Cả tháng' bên cạnh chỉ tính khoản đã khớp kế hoạch"
              >
                Tổng tiền về trong tháng:{" "}
                <span className="text-emerald-400 font-semibold">{formatCurrencyVND(weekSummary?.monthlyPlan.totalReceived ?? 0)}</span>
              </div>
            </div>
          </div>
          {!weekSummary && <Skeleton />}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {(weekSummary?.weeklyPlan ?? []).map((w) => (
              <button
                key={w.weekIndex}
                type="button"
                onClick={() => setExpandedWeek((cur) => (cur === w.weekIndex ? null : w.weekIndex))}
                className={cn(
                  "rounded-xl p-3.5 text-left border transition-all relative overflow-hidden",
                  expandedWeek === w.weekIndex
                    ? "bg-amber-500/15 border-amber-500/50 shadow-[0_0_15px_rgba(224,163,39,0.2)] ring-1 ring-amber-500/30"
                    : "bg-white/[0.02] border-white/5 hover:bg-white/[0.05] hover:border-white/15"
                )}
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-muted2">
                    Tuần {w.weekIndex}
                  </p>
                  <span className="text-[10px] text-muted2 font-mono">{formatDateVN(w.start).slice(0, 5)}–{formatDateVN(w.end).slice(0, 5)}</span>
                </div>
                <p
                  className={cn("text-2xl font-bold font-mono mt-2", w.rate === null ? "text-muted2" : w.rate >= 1 ? "text-emerald-400" : "text-alert")}
                  title="% thực hiện = tiền về trong tuần của các hoá đơn hẹn thu tuần này và khoản trượt các tuần trước / kế hoạch thu tuần (đã trừ khoản về sớm, đã cộng khoản trượt)"
                >
                  {w.rate === null ? "—" : pct(w.rate)}
                </p>
                <p className="text-[11px] text-muted2 -mt-0.5">thực hiện kế hoạch</p>
                <p className="text-xs font-mono text-ink mt-1.5">
                  <span className="text-emerald-400 font-semibold">{formatCurrencyVND(w.collected)}</span>
                  <span className="text-muted2"> / {formatCurrencyVND(w.planned)}</span>
                </p>
                <div className="mt-2 space-y-0.5 border-t border-white/5 pt-1.5 text-[11px] text-muted2">
                  {w.earlyDeducted > 0 && (
                    <p className="flex justify-between gap-2" title="Khách đã trả trước ở các tuần trước cho hoá đơn hẹn thu tuần này — đã trừ khỏi kế hoạch tuần này">
                      <span>Đã trừ về sớm</span>
                      <span className="font-mono text-ink">−{formatCurrencyVND(w.earlyDeducted)}</span>
                    </p>
                  )}
                  {w.carried > 0 && (
                    <p className="flex justify-between gap-2" title="Hoá đơn hẹn thu các tuần trước mà chưa thu xong — đẩy sang kế hoạch tuần này">
                      <span>Trượt từ tuần trước</span>
                      <span className="font-mono text-alert">+{formatCurrencyVND(w.carried)}</span>
                    </p>
                  )}
                  <p className="flex justify-between gap-2" title="Tiền về trong tuần này của hoá đơn hẹn thu các tuần SAU — đã trừ khỏi kế hoạch của tuần đó">
                    <span>Về sớm</span>
                    <span className="font-mono text-ink">{formatCurrencyVND(w.early)}</span>
                  </p>
                  <p className="flex justify-between gap-2" title="Tiền về trong tuần này của hoá đơn không hẹn thu trong tháng — không tính vào % thực hiện">
                    <span>Ngoài kế hoạch</span>
                    <span className="font-mono text-ink">{formatCurrencyVND(w.outsidePlan)}</span>
                  </p>
                  <p
                    className="flex justify-between gap-2 border-t border-white/10 pt-1 mt-1 font-semibold"
                    title="Toàn bộ tiền về trong tuần của cả công ty (kể cả khoản chưa khớp hoá đơn) — cộng các tuần bằng 'Tổng tiền về trong tháng'"
                  >
                    <span>Tổng tiền về</span>
                    <span className="font-mono text-emerald-400">{formatCurrencyVND(w.received)}</span>
                  </p>
                </div>
              </button>
            ))}
          </div>

          {expandedWeek !== null && (
            <div className="mt-4 rounded-xl border border-white/5 bg-black/40 overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="bg-white/[0.04] text-muted-foreground border-b border-white/5">
                  <tr>
                    <th className="text-left font-medium px-3.5 py-2.5">Khách hàng</th>
                    <th className="text-left font-medium px-3.5 py-2.5">Số hoá đơn</th>
                    <th className="text-left font-medium px-3.5 py-2.5">Loại</th>
                    <th className="text-right font-medium px-3.5 py-2.5" title="Phần của hoá đơn nằm trong kế hoạch của tuần này">Số tiền trong kế hoạch tuần</th>
                    <th className="text-left font-medium px-3.5 py-2.5">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {expandedWeekLines.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3.5 py-4 text-center text-muted-foreground">
                        Không có khoản nào trong kế hoạch thu tuần này.
                      </td>
                    </tr>
                  )}
                  {expandedWeekLines.map((l, i) => {
                    const r = l.row;
                    return (
                      <tr key={`${l.id ?? i}-${l.kind}`} className="hover:bg-white/[0.02]">
                        <td className="px-3.5 py-2 text-ink font-medium whitespace-nowrap" title={r?.customerName}>{r?.customerCode ?? l.customerCode ?? "—"}</td>
                        <td className="px-3.5 py-2 font-mono text-amber-300/90">{r?.invoiceNumber ?? l.invoiceNumber ?? "—"}</td>
                        <td className="px-3.5 py-2 whitespace-nowrap">
                          {l.kind === "carried" ? (
                            <span className="text-alert font-medium">Trượt từ tuần {l.fromWeek}</span>
                          ) : l.earlyDeducted > 0 ? (
                            <span className="text-muted2" title={`Hoá đơn ${formatCurrencyVND(l.originalAmount ?? 0)}, đã về sớm ${formatCurrencyVND(l.earlyDeducted)} ở các tuần trước (đã trừ)`}>
                              Hẹn tuần này · đã trừ về sớm {formatCurrencyVND(l.earlyDeducted)}
                            </span>
                          ) : (
                            <span className="text-muted2">Hẹn tuần này</span>
                          )}
                        </td>
                        <td className="px-3.5 py-2 text-right font-mono font-semibold text-ink">{formatCurrencyVND(l.amount)}</td>
                        <td className="px-3.5 py-2">
                          {!r ? (
                            <span className="text-muted2">—</span>
                          ) : r.debtStatus === "PAID" ? (
                            <span className="text-emerald-400 font-medium inline-flex items-center gap-1">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Đã về{r.lastPaymentDate ? ` ngày ${formatDateVN(r.lastPaymentDate)}` : ""}
                            </span>
                          ) : Number(r.paidAmount) > 0 ? (
                            <span className="text-emerald-400 font-medium whitespace-pre-wrap font-mono">
                              Đã về {formatCurrencyVND(Number(r.paidAmount))}
                              {r.lastPaymentDate ? ` ngày ${formatDateVN(r.lastPaymentDate)}` : ""}
                            </span>
                          ) : (
                            <span className="text-alert font-medium">Chưa về</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {expandedWeekLines.length > 0 && (
                  <tfoot className="border-t-2 border-white/10 bg-white/[0.03]">
                    <tr>
                      <td colSpan={3} className="px-3.5 py-2.5 font-semibold text-ink">
                        Tổng kế hoạch tuần {expandedWeek} ({expandedWeekLines.length} dòng)
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono font-bold text-ink">
                        {formatCurrencyVND(expandedWeekLines.reduce((s, l) => s + l.amount, 0))}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "debt" && canEditTerm && pendingRows.length > 0 && (
        <div className="glass-card border border-amber-500/40 p-5 space-y-3">
          <h3 className="font-semibold text-ink text-sm">Ngày hẹn thu chờ duyệt ({pendingRows.length})</h3>
          <ul className="divide-y divide-white/5 text-xs">
            {pendingRows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-ink">
                  {r.salesEmployee?.name ?? "Chưa gán"} · {r.customerName} · HĐ {r.invoiceNumber ?? "—"} · hạn {formatDateVN(r.dueDate)} · xin hẹn{" "}
                  <span className="font-mono font-semibold text-amber-400">{formatDateVN(r.pendingExpectedDate)}</span>
                </span>
                <span className="flex gap-2">
                  <button type="button" onClick={() => handleReviewExpectedDate(r.id, true)} className="rounded-lg border border-emerald-500/50 px-3 py-1 text-emerald-400">
                    Duyệt
                  </button>
                  <button type="button" onClick={() => handleReviewExpectedDate(r.id, false)} className="rounded-lg border border-brandRed-500/50 px-3 py-1 text-alert">
                    Không duyệt
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === "plan" && <DebtFollowUpPanel isAdmin={isAdmin} employeeId={employeeId} />}

      {tab === "plan" && isAdmin && <DebtUnmatchedPaymentsPanel />}

      {tab === "debt" && isAdmin && summary?.perEmployee && summary.perEmployee.length > 0 && (
        <div className="glass-card border border-white/10 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-ink text-sm">Công nợ theo từng Nhân viên kinh doanh</h3>
            <span className="text-xs text-muted2 font-mono">{summary.perEmployee.length} nhân viên</span>
          </div>
          <div className="rounded-xl border border-white/5 bg-black/40 overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead className="bg-white/[0.04] text-muted-foreground border-b border-white/5">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">Nhân viên</th>
                  <th className="text-right font-medium px-4 py-2.5">Tổng công nợ</th>
                  <th className="text-right font-medium px-4 py-2.5">Quá hạn</th>
                  <th className="text-right font-medium px-4 py-2.5">Nợ xấu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {summary.perEmployee.map((e) => (
                  <tr key={e.employeeId} className="hover:bg-white/[0.02] transition-colors">
                    <td className="px-4 py-2 text-ink font-medium">{e.employeeName}</td>
                    <td className="px-4 py-2 text-right font-mono text-ink font-medium">{formatCurrencyVND(e.totalDebt)}</td>
                    <td className="px-4 py-2 text-right font-mono text-alert font-medium">{formatCurrencyVND(e.overdueDebt)}</td>
                    <td className="px-4 py-2 text-right font-mono text-alert font-bold">{formatCurrencyVND(e.badDebt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "import" && isAdmin && (
          <div className="glass-card border border-white/10 p-5 space-y-3">
            <p className="text-xs text-muted2">Nhập file Excel công nợ gốc, hoá đơn mới và tiền về.</p>
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={baselineInputRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImport("baseline", f);
                e.target.value = "";
              }}
            />
            <button
              onClick={() => baselineInputRef.current?.click()}
              disabled={uploadingBaseline}
              className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs font-semibold text-ink hover:bg-white/[0.08] hover:border-white/20 disabled:opacity-60 transition-all"
            >
              <UploadCloud className="h-4 w-4 text-amber-400" />
              {uploadingBaseline ? "Đang nhập..." : "Nhập công nợ gốc"}
            </button>
            <input
              ref={newInvoicesInputRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImport("new-invoices", f);
                e.target.value = "";
              }}
            />
            <button
              onClick={() => newInvoicesInputRef.current?.click()}
              disabled={uploadingNewInvoices}
              className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs font-semibold text-ink hover:bg-white/[0.08] hover:border-white/20 disabled:opacity-60 transition-all"
            >
              <UploadCloud className="h-4 w-4 text-amber-400" />
              {uploadingNewInvoices ? "Đang nhập..." : "Nhập HĐ mới"}
            </button>
            <button
              onClick={() => setShowPaymentsWizard(true)}
              className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-brandRed-600 to-brandRed-700 hover:from-brandRed-500 hover:to-brandRed-600 px-4 py-2 text-xs font-semibold text-white shadow-[0_0_15px_rgba(200,16,46,0.3)] transition-all"
            >
              <UploadCloud className="h-4 w-4" />
              Cập nhật Tiền về
            </button>
            <PaymentSheetSync />
          </div>
          </div>
      )}

      {tab === "debt" && (
        <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/debt/reminders"
            className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs font-semibold text-ink hover:bg-white/[0.08] hover:border-white/20 transition-all"
          >
            <Mail className="h-4 w-4 text-amber-400" />
            Lịch sử thư nhắc
          </Link>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as DebtStatus | "NO_SCHEDULE" | "SLIPPED" | "")}
            className="text-xs bg-card text-ink rounded-xl border border-white/10 py-2 px-3 focus:outline-none focus:ring-1 focus:ring-amber-500"
          >
            <option value="">Tất cả trạng thái</option>
            {Object.entries(DEBT_STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
            <option value="NO_SCHEDULE">Chưa có lịch thanh toán</option>
            <option value="SLIPPED">Trượt kế hoạch (cần thu tuần này)</option>
          </select>
          <input
            type="month"
            value={invoiceMonthFilter}
            onChange={(e) => setInvoiceMonthFilter(e.target.value)}
            aria-label="Lọc hoá đơn theo tháng chứng từ"
            title="Lọc theo tháng chứng từ (ngày hoá đơn phát sinh)"
            className="text-xs bg-card text-ink rounded-xl border border-white/10 py-2 px-3 focus:outline-none focus:ring-1 focus:ring-amber-500 font-mono"
          />
          {invoiceMonthFilter && (
            <button
              type="button"
              onClick={() => setInvoiceMonthFilter("")}
              className="text-xs text-amber-400 hover:text-amber-300 underline underline-offset-2"
            >
              Bỏ lọc tháng
            </button>
          )}
          {isAdmin && nvkdOptions.length > 0 && (
            <select
              value={nvkdFilter}
              onChange={(e) => setNvkdFilter(e.target.value)}
              className="text-xs bg-card text-ink rounded-xl border border-white/10 py-2 px-3 focus:outline-none focus:ring-1 focus:ring-amber-500"
            >
              <option value="">Tất cả NVKD</option>
              {nvkdOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="glass-card border border-white/10 overflow-hidden shadow-[0_4px_24px_rgba(0,0,0,0.3)]">
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="bg-white/[0.04] text-muted-foreground border-b border-white/5 backdrop-blur-md">
              <tr>
                <th className="text-left font-medium px-4 py-3">Khách hàng</th>
                <th className="text-left font-medium px-4 py-3">Số hoá đơn</th>
                <th className="text-left font-medium px-4 py-3">Ngày chứng từ</th>
                <th className="text-left font-medium px-4 py-3">NVKD</th>
                <SortableTh field="dueDate" sort={sort} onSort={handleSort}>
                  Hạn thanh toán
                </SortableTh>
                <th className="text-right font-medium px-4 py-3">Số ngày quá hạn</th>
                <th className="text-right font-medium px-4 py-3">Số tiền HĐ</th>
                <SortableTh field="remaining" sort={sort} onSort={handleSort} align="right">
                  Còn phải thu
                </SortableTh>
                <th className="text-left font-medium px-4 py-3">Trạng thái</th>
                <th className="text-left font-medium px-4 py-3">Ngày thanh toán / dự kiến</th>
                {isAdmin && <th className="text-left font-medium px-4 py-3">Tiền về</th>}
                <th className="text-left font-medium px-4 py-3">Thư nhắc</th>
              </tr>
              <tr className="bg-black/30 border-t border-white/5">
                {/* Ô tìm kiếm rộng 3 cột (Khách hàng + Số hoá đơn + Ngày chứng từ) để nhìn rõ chữ đang gõ */}
                <th colSpan={3} className="px-4 py-2 font-normal">
                  <FilterInput value={filterCustomer} onChange={setFilterCustomer} placeholder="Tìm số HĐ, mã khách..." />
                </th>
                <th colSpan={3} className="px-4 py-2 text-right font-normal text-xs text-muted2">
                  Tổng {visibleRows.length} hoá đơn đang lọc
                </th>
                <th className="px-4 py-2 text-right font-mono text-ink">{formatCurrencyVND(filteredTotals.original)}</th>
                <th className="px-4 py-2 text-right font-mono text-alert">{formatCurrencyVND(filteredTotals.remaining)}</th>
                <th colSpan={isAdmin ? 4 : 3} />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {isLoading && (
                <tr>
                  <td colSpan={isAdmin ? 12 : 11} className="px-4 py-8 text-center text-muted-foreground">
                    <div className="inline-flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-amber-400 animate-ping" />
                      <Skeleton label="Đang tải danh sách công nợ..." rows={5} />
                    </div>
                  </td>
                </tr>
              )}
              {!isLoading && visibleRows.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 12 : 11} className="px-4 py-8 text-center text-muted-foreground">
                    <EmptyState title="Không còn công nợ nào khớp bộ lọc" />
                  </td>
                </tr>
              )}
              {pagedRows.map((r) => (
                <tr key={r.id} className="hover:bg-white/[0.02] transition-colors">
                  <td className="px-4 py-2.5 font-medium text-ink whitespace-nowrap" title={r.customerName}>{r.customerCode}</td>
                  <td className="px-4 py-2.5 font-mono text-amber-300/90 font-semibold">{r.invoiceNumber ?? "—"}</td>
                  <td className="px-4 py-2.5 font-mono text-muted2">{formatDateVN(r.invoiceDate)}</td>
                  <td className="px-4 py-2.5">
                    {isAdmin ? (
                      <select
                        value={r.salesEmployee?.id ?? ""}
                        onChange={(e) => handleAdminInvoiceEdit(r, { salesEmployeeId: e.target.value || null })}
                        className="input !py-1 !text-xs !bg-black/40 !border-white/10 w-32 rounded-lg"
                      >
                        <option value="">— Chưa gán —</option>
                        {assignableEmployees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      r.salesEmployee?.name ?? "—"
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono">
                    {canEditTerm ? (
                      <input
                        type="date"
                        defaultValue={toDateInputValueVN(r.dueDate)}
                        onBlur={(e) => handleAdminInvoiceEdit(r, { dueDate: e.target.value || null })}
                        className="input !py-1 !text-xs !bg-black/40 !border-white/10 w-36 rounded-lg font-mono"
                      />
                    ) : (
                      formatDateVN(r.dueDate)
                    )}
                  </td>
                  <td className={cn("px-4 py-2.5 text-right font-mono", r.daysOverdue !== null && r.daysOverdue > 0 ? "text-alert font-bold" : "text-muted2")}>
                    {r.daysOverdue === null ? "—" : r.daysOverdue}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-ink">{formatCurrencyVND(Number(r.originalAmount))}</td>
                  <td
                    className={cn(
                      "px-4 py-2.5 text-right font-mono font-bold",
                      r.debtStatus !== "CURRENT" && r.debtStatus !== "PAID" ? "text-alert" : "text-emerald-400"
                    )}
                  >
                    {formatCurrencyVND(r.remaining)}
                  </td>
                  <td className="px-4 py-2.5">
                    <DebtStatusBadge status={r.debtStatus} />
                  </td>
                  <td className="px-4 py-2.5">
                    {r.debtStatus === "PAID" ? (
                      <span className="text-xs font-mono text-emerald-400 font-medium">{formatDateVN(r.lastPaymentDate)}</span>
                    ) : (
                      <div className="flex flex-col items-start gap-1">
                        {!isAdmin && r.expectedPaymentDate ? (
                          <span className="font-mono text-xs text-ink" title="Đã điền ngày dự kiến — chỉ quản trị viên được sửa">
                            {formatDateVN(r.expectedPaymentDate)}
                          </span>
                        ) : (
                          <input
                            type="date"
                            key={r.expectedPaymentDate}
                            defaultValue={toDateInputValueVN(r.expectedPaymentDate)}
                            onBlur={(e) => handleExpectedDateChange(r.id, e.target.value)}
                            className="input !py-1 !text-xs !bg-black/40 !border-white/10 w-36 rounded-lg font-mono"
                          />
                        )}
                        {r.pendingExpectedDate && (
                          <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
                            Chờ duyệt: hẹn {formatDateVN(r.pendingExpectedDate)}
                          </span>
                        )}
                        {r.slippedWeeks > 0 && (
                          <span
                            className={cn(
                              "rounded-md border px-1.5 py-0.5 text-[10px] font-medium",
                              r.slippedWeeks >= 3 ? "border-brandRed-500/50 bg-brandRed-500/15 text-alert" : "border-amber-500/40 bg-amber-500/10 text-amber-400"
                            )}
                            title="Ngày dự kiến đã qua mà chưa thu đủ — cần thu tiếp tuần này. Điền ngày dự kiến mới nếu khách hẹn lại."
                          >
                            Trượt {r.slippedWeeks} tuần
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  {isAdmin && (
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => setPaymentInvoice({ id: r.id, customerName: r.customerName, invoiceNumber: r.invoiceNumber })}
                        className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-400 hover:bg-emerald-500/20 transition-colors"
                        title="Nhập tay tiền về + ngày về, xem lịch sử tiền về"
                      >
                        <Banknote className="h-3.5 w-3.5" /> Tiền về
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteInvoice(r)}
                        className="mt-1 flex items-center gap-1 whitespace-nowrap rounded-lg border border-white/10 px-2.5 py-1 text-xs text-muted2 hover:border-alert/40 hover:text-alert transition-colors"
                        title="Xoá hoá đơn không thuộc phòng"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Xoá
                      </button>
                    </td>
                  )}
                  <td className="px-4 py-2.5">
                    {r.reminderMilestone ? (
                      (() => {
                        // customersData chưa tải xong thì chưa disable — server vẫn báo thiếu email nếu có.
                        const missingEmail = !!customersData && !customerEmailByCode.get(normalizeCustomerCode(r.customerCode));
                        return (
                          <button
                            type="button"
                            onClick={() => handleSendReminder(r, r.reminderMilestone!)}
                            disabled={busyRow === r.id || missingEmail}
                            className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-400 hover:bg-amber-500/20 disabled:opacity-40 transition-colors"
                            title={
                              missingEmail
                                ? "Khách hàng chưa có email — điền ở trang Khách hàng"
                                : `Gửi thư nhắc (${DEBT_REMINDER_MILESTONE_LABEL[r.reminderMilestone]}) cho khách hàng ngay`
                            }
                          >
                            <Send className="h-3.5 w-3.5" /> {busyRow === r.id ? "Đang gửi..." : "Gửi ngay"}
                          </button>
                        );
                      })()
                    ) : (
                      <span className="text-muted2">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {!isLoading && visibleRows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted2">
          <span>
            Tổng <strong className="text-ink font-mono">{visibleRows.length}</strong> hoá đơn — trang {currentPage}/{totalPages}
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
                className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 hover:bg-white/[0.08] disabled:opacity-30 transition-colors"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Trước
              </button>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 hover:bg-white/[0.08] disabled:opacity-30 transition-colors"
              >
                Sau <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}
        </>
      )}

      {showPaymentsWizard &&<DebtPaymentsImportWizard onClose={() => setShowPaymentsWizard(false)} />}
      {paymentInvoice && <ManualPaymentModal invoice={paymentInvoice} onClose={() => setPaymentInvoice(null)} />}
    </div>
  );
}
