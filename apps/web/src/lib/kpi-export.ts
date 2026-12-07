import ExcelJS from "exceljs";
import { CORRECTION_CAUSES, DELAY_CATEGORIES } from "./admin-kpi";
import type { KpiData, LockInfo } from "./kpi-snapshot";

export type Scope = { kind: "all" } | { kind: "admin"; adminId: string } | { kind: "sales"; employeeId: string };

export const kpiFileName = (year: number, month: number, locked: boolean) => `Danh_gia_KPI_PKD1_T${month}-${year}${locked ? "" : "_TAM-TINH"}.xlsx`;

export function scopeData(data: KpiData, scope: Scope): KpiData {
  if (scope.kind === "all") return data;
  const sales = scope.kind === "sales" ? data.sales.filter((s) => s.employeeId === scope.employeeId) : [];
  const admins = scope.kind === "admin" ? data.admins.filter((a) => a.adminId === scope.adminId) : [];
  const ids = new Set([...sales.map((s) => s.employeeId), ...admins.map((a) => a.adminId)]);
  return { schema: 1, sales, admins, notes: Object.fromEntries(Object.entries(data.notes).filter(([k]) => ids.has(k))) };
}

const MONEY = "#,##0";
const DELAY_STATUS: Record<string, string> = { PENDING: "Chờ duyệt", APPROVED: "Đã duyệt", REJECTED: "Từ chối" };
const thin = { style: "thin" as const, color: { argb: "FFBFBFBF" } };
const border = { top: thin, left: thin, bottom: thin, right: thin };

const vnDate = (v: Date | string | null | undefined) =>
  v ? new Date(new Date(v).getTime() + 7 * 3600_000).toISOString().slice(0, 10).split("-").reverse().join("/") : "";
const ratio = (a: number, t: number | null) => (t != null && t > 0 ? a / t : "—");

function sheet(wb: ExcelJS.Workbook, name: string, widths: number[]) {
  const ws = wb.addWorksheet(name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31), {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  ws.columns = widths.map((width) => ({ width }));
  return ws;
}
function merged(ws: ExcelJS.Worksheet, value: string, n: number, font: Partial<ExcelJS.Font>, align: "left" | "center" = "center") {
  const r = ws.addRow([value]);
  ws.mergeCells(r.number, 1, r.number, n);
  r.getCell(1).font = font;
  r.getCell(1).alignment = { horizontal: align, vertical: "top", wrapText: true };
  return r;
}
function row(ws: ExcelJS.Worksheet, values: unknown[], opt: { head?: boolean; bold?: boolean; fmt?: Record<number, string> } = {}) {
  const r = ws.addRow(values);
  for (let i = 1; i <= values.length; i++) {
    const c = r.getCell(i);
    c.border = border;
    c.alignment = { vertical: "middle", wrapText: true, ...(opt.head ? { horizontal: "center" as const } : {}) };
    if (opt.head) {
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    } else if (opt.bold) {
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDDEBF7" } };
      c.font = { bold: true };
    }
    if (!opt.head && opt.fmt?.[i]) c.numFmt = opt.fmt[i];
  }
  return r;
}
function sign(ws: ExcelJS.Worksheet, cols: number[]) {
  ws.addRow([]);
  const r = ws.addRow([]);
  ["Người được đánh giá", "Trưởng phòng", "Giám đốc"].forEach((name, i) => {
    r.getCell(cols[i]).value = name;
    r.getCell(cols[i]).font = { bold: true };
    r.getCell(cols[i]).alignment = { horizontal: "center" };
  });
}

export async function buildKpiWorkbook(args: { year: number; month: number; data: KpiData; scope: Scope; lock: LockInfo | null; now?: Date }): Promise<Buffer> {
  const { year, month, lock, scope } = args;
  const data = scopeData(args.data, scope);
  const asOf = vnDate(lock ? lock.lockedAt : args.now ?? new Date());
  const period = `THÁNG ${month}/${year}`;
  const sub = lock ? `Tháng ${month}/${year} · Đã chốt ngày ${asOf} bởi ${lock.lockedByName}` : `Tháng ${month}/${year} · TẠM TÍNH · Số liệu ngày ${asOf}`;
  const debtNote = `Nợ quá hạn và Thu hồi nợ (20đ) tính theo công nợ tại ngày ${asOf}, không phải số cuối tháng ${month}.`;
  const trial = year === 2026 && month === 10;
  const wb = new ExcelJS.Workbook();
  const title = (ws: ExcelJS.Worksheet, value: string, n: number) => {
    merged(ws, value, n, { bold: true, size: 14, color: { argb: "FF1F4E78" } });
    merged(ws, sub, n, { italic: true, size: 10 });
    ws.addRow([]);
  };
  const small = { italic: true, size: 9 };

  if (scope.kind === "all") {
    const ws = sheet(wb, "Tổng hợp", [6, 26, 11, 11, 10, 10, 10, 11, 10, 10, 9, 10, 15, 22]);
    title(ws, `BẢNG TỔNG HỢP ĐÁNH GIÁ KPI KINH DOANH – ${period}`, 14);
    row(ws, ["STT", "Nhân viên", "Doanh số", "DS ngành SX", "KH mới", "CSKH / gặp KH", "Nợ quá hạn", "Thu hồi nợ", "Thái độ", "Điểm tuần", "Điểm trừ", "Tổng điểm", "Xếp loại", "Mức thưởng"], { head: true });
    [...data.sales].sort((a, b) => b.totalScore - a.totalScore).forEach((s, i) => {
      const r = row(ws, [i + 1, s.employeeName, s.scoreRevenue, s.scoreSX, s.scoreNewCustomers, s.scoreVisit, s.scoreDebtOverdue, s.scoreDebtCollection, s.scoreAttitude, s.scoreWeek, s.defectPenalty + s.carePenalty + s.profilePenalty, null, s.gradeLabel, s.bonusSuggestion]);
      r.getCell(12).value = { formula: `MAX(0,ROUND(SUM(C${r.number}:J${r.number})-K${r.number},1))`, result: s.totalScore };
    });
    ws.addRow([]);
    for (const a of data.admins) row(ws, ["", `${a.adminName} (Admin, thang riêng)`, "", "", "", "", "", "", "", "", "", a.kpi.total, a.kpi.label, trial ? "Tháng chạy thử" : ""], { bold: true });
    merged(ws, "Xếp loại: A từ 90 · B từ 80 · C từ 70 · D từ 60 · F dưới 60.", 14, small, "left");
    merged(ws, debtNote, 14, small, "left");
  }

  for (const s of data.sales) {
    const ws = sheet(wb, s.employeeName, [6, 44, 18, 18, 11, 11, 11, 28]);
    title(ws, `PHIẾU ĐÁNH GIÁ KPI – ${s.employeeName.toUpperCase()}`, 8);
    row(ws, ["STT", "Chỉ tiêu đánh giá", "Kế hoạch", "Thực hiện", "Tỷ lệ đạt", "Điểm tối đa", "Điểm đạt", "Ghi chú"], { head: true });
    const items: [string, unknown, unknown, unknown, number, number, string][] = [
      ["Doanh số tổng" + (s.revenueBonus ? ` (gồm thưởng vượt ${s.revenueBonus}đ)` : ""), s.targetRevenue, s.actualRevenue, ratio(s.actualRevenue, s.targetRevenue), s.weightRevenue, s.scoreRevenue, MONEY],
      ["Doanh số ngành Sản xuất" + (s.revenueSXBonus ? ` (gồm thưởng vượt ${s.revenueSXBonus}đ)` : ""), s.targetRevenueSX, s.actualRevenueSX, ratio(s.actualRevenueSX, s.targetRevenueSX), s.weightRevenueSX, s.scoreSX, MONEY],
      ["Khách hàng mới", s.targetNewCustomers ?? "—", s.actualNewCustomers ?? 0, ratio(s.actualNewCustomers ?? 0, s.targetNewCustomers), s.weightNewCustomers, s.scoreNewCustomers, "General"],
      ["CSKH / đi gặp khách hàng", s.visitTarget, s.approvedVisitCount, ratio(s.approvedVisitCount, s.visitTarget), s.weightVisit, s.scoreVisit, "General"],
      ["Tỷ lệ nợ quá hạn / tổng công nợ (*)", "< 15%", s.debtOverduePct == null ? "—" : s.debtOverduePct / 100, "", 10, s.scoreDebtOverdue, "0.0%"],
      ["Tỷ lệ thu hồi công nợ (*)", 1, s.debtCollectionRatePct == null ? "—" : s.debtCollectionRatePct / 100, "", 10, s.scoreDebtCollection, "0.0%"],
      ["Thái độ và kỷ luật", "0 vi phạm", `${s.violationCount} vi phạm`, "", 2, s.scoreAttitude, "General"],
      ["Điểm tuần (kế hoạch làm việc)", "Các tuần × 2đ, quy về 8đ", s.scoreWeek, "", 8, s.scoreWeek, "General"],
    ];
    let first = 0, last = 0;
    items.forEach(([label, plan, actual, rate, max, score, f], i) => {
      const r = row(ws, [i + 1, label, plan, actual, rate, max, score, ""], { fmt: { 3: f, 4: f, 5: "0.0%", 7: "0.0" } });
      first ||= r.number;
      last = r.number;
    });
    let lastMinus = last;
    for (const [label, v] of [["Trừ: biên bản hàng lỗi", s.defectPenalty], ["Trừ: ghi chăm sóc khống", s.carePenalty], ["Trừ: hồ sơ khách hàng thiếu", s.profilePenalty]] as const)
      lastMinus = row(ws, ["", label, "", "", "", "", v, ""]).number;
    const t = row(ws, ["", "TỔNG ĐIỂM", "", "", "", 100, null, ""], { bold: true, fmt: { 7: "0.0" } });
    t.getCell(7).value = { formula: `MAX(0,ROUND(SUM(G${first}:G${last})-SUM(G${last + 1}:G${lastMinus}),1))`, result: s.totalScore };
    for (const [label, v] of [["XẾP LOẠI", s.gradeLabel], ["MỨC THƯỞNG ĐỀ XUẤT", s.bonusSuggestion], ["NHẬN XÉT", data.notes[s.employeeId] ?? ""]]) {
      const r = row(ws, ["", label, v, "", "", "", "", ""], { bold: label !== "NHẬN XÉT" });
      ws.mergeCells(r.number, 3, r.number, 8);
      if (label === "NHẬN XÉT") r.height = 48;
    }
    ws.addRow([]);
    merged(ws, "(*) " + debtNote, 8, small, "left");
    sign(ws, [2, 4, 8]);
  }

  data.admins.forEach(({ adminId, adminName, kpi }, idx) => {
    const suf = data.admins.length > 1 ? ` ${idx + 1}` : "";
    const ad = sheet(wb, `Admin kinh doanh${suf}`, [6, 52, 62, 11, 10, 24]);
    title(ad, `PHIẾU ĐÁNH GIÁ KPI – ${adminName.toUpperCase()} (ADMIN KINH DOANH)${trial ? " – THÁNG CHẠY THỬ" : ""}`, 6);
    row(ad, ["STT", "Chỉ tiêu đánh giá", "Số liệu", "Điểm tối đa", "Điểm đạt", "Ghi chú"], { head: true });
    let first = 0, last = 0;
    kpi.items.forEach((it, i) => {
      const r = row(ad, [i + 1, it.label, it.detail, it.max, it.score, ""], { fmt: { 5: "0.0" } });
      first ||= r.number;
      last = r.number;
    });
    const t = row(ad, ["", "TỔNG ĐIỂM", "", 100, null, ""], { bold: true, fmt: { 5: "0.0" } });
    t.getCell(5).value = { formula: `ROUND(SUM(E${first}:E${last}),1)`, result: kpi.total };
    row(ad, ["", "XẾP LOẠI", kpi.label, "", "", ""], { bold: true });
    const note = row(ad, ["", "NHẬN XÉT", data.notes[adminId] ?? "", "", "", ""]);
    ad.mergeCells(note.number, 3, note.number, 6);
    note.height = 48;
    sign(ad, [2, 3, 6]);

    const wk = sheet(wb, `Admin - điểm tuần${suf}`, [24, 22, 22, 14, 22, 22, 11, 11]);
    title(wk, `ADMIN KINH DOANH – ĐIỂM TUẦN – ${period}`, 8);
    row(wk, ["Tuần", "Tiền về D+1 (25)", "Phiếu 2 ngày (20)", "Lỗi đơn (20)", "Giao đúng hạn (20)", "Khiếu nại 24h (15)", "Điểm /100", "Điểm tuần"], { head: true });
    const cell = (points: number, ok: number, total: number) => `${points}đ (${total ? `${ok}/${total}` : "không phát sinh"})`;
    for (const w of kpi.weeks)
      row(wk, [w.label, cell(w.payments.points, w.payments.onTime, w.payments.total), cell(w.slips.points, w.slips.onTime, w.slips.total), `${w.adminDefects.points}đ (${w.adminDefects.count} lỗi)`, `${w.deliveries.points}đ (${w.deliveries.pct ?? "—"}%)`, cell(w.complaints.points, w.complaints.ok, w.complaints.total), w.score, w.weekPoint]);

    const lt = sheet(wb, `Admin - giao trễ${suf}`, [6, 18, 18, 46, 14, 13, 12, 17, 16, 40]);
    title(lt, `DÒNG GIAO TRỄ – ${period}`, 10);
    row(lt, ["STT", "Số PO", "Mã hàng", "Tên hàng", "Mã khách", "Ngày yêu cầu", "Số lượng", "Giá trị PO", "Kết luận", "Lý do trễ"], { head: true });
    kpi.lateLines.filter((l) => l.verdict === "LATE" || l.verdict === "EXEMPT").forEach((l, i) => {
      const why = l.reason ? [DELAY_CATEGORIES[l.reason.category] ?? l.reason.category, l.reason.note, DELAY_STATUS[l.reason.status] ?? l.reason.status].filter(Boolean).join(" · ") : "";
      row(lt, [i + 1, l.poCode, l.itemCode, l.itemName, l.customerCode, vnDate(l.requestedDeliveryDate), Number(l.poQuantity), Number(l.poValue), l.verdict === "LATE" ? "Trễ" : "Trễ – được loại", why], { fmt: { 7: MONEY, 8: MONEY } });
    });

    if (kpi.corrections.length) {
      const cr = sheet(wb, `Admin - HĐ điều chỉnh${suf}`, [6, 16, 14, 50, 14, 18, 28]);
      title(cr, `HOÁ ĐƠN THAY THẾ / ĐIỀU CHỈNH – ${period}`, 7);
      row(cr, ["STT", "Số hoá đơn", "Ngày", "Khách hàng", "Loại", "Số tiền", "Nguyên nhân"], { head: true });
      kpi.corrections.forEach((c, i) =>
        row(cr, [i + 1, c.invoiceNumber, vnDate(c.invoiceDate), c.customerName, c.kind === "REPLACEMENT" ? "Thay thế" : "Điều chỉnh", Number(c.amount), c.cause ? CORRECTION_CAUSES[c.cause] ?? c.cause : "Chưa gán (tính lỗi Admin)"], { fmt: { 6: MONEY } })
      );
    }
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}
