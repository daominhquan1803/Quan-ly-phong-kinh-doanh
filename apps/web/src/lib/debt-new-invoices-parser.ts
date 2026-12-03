import { readSheet, listSheetNames, parseExcelDate, parseNumber } from "./excel-parser";
import { debtCustomerCode, isNonPkd1Customer } from "./debt-customer-match";

export type InvoiceKind = "NORMAL" | "REPLACEMENT" | "ADJUSTMENT" | "SUPERSEDED" | "ADJUSTED_ORIGINAL";

export interface ParsedNewInvoiceRow {
  rowNumber: number;
  customerCodeRaw: string;
  customerCode: string;
  customerName: string;
  invoiceNumber: string;
  invoiceDate: Date | null;
  originalAmount: number;
  amisEmployeeCode: string | null;
  invoiceStatusRaw: string;
  kind: InvoiceKind;
  /** Số hoá đơn cũ mà hoá đơn này thay thế / điều chỉnh (cùng khách) — các hoá đơn đó sẽ bị XOÁ khỏi công nợ. */
  replaces: string[];
  /** Hạn nợ suy ra ngay từ file (chỉ bảng kê Marukoh bán cho Hongrun); khách có thời hạn nợ riêng thì dùng thời hạn đó. */
  dueDate?: Date | null;
}

/** Hoá đơn cần xoá khỏi công nợ vì đã bị thay thế / điều chỉnh. replacedBy = số hoá đơn thay thế (nếu biết). */
export interface InvoiceRemoval {
  customerCode: string;
  invoiceNumber: string;
  reason: "REPLACED" | "ADJUSTED";
  replacedBy: string | null;
}

const HEADERS = {
  invoiceNumber: "Số hóa đơn",
  invoiceDate: "Ngày hóa đơn",
  customerName: "Tên khách hàng",
  totalAmount: "Tổng tiền quy đổi",
  status: "Trạng thái hóa đơn",
  employeeCode: "Mã nhân viên",
  customerCode: "Mã khách hàng",
} as const;

export class DebtNewInvoicesParseError extends Error {}

/**
 * Phân loại "Trạng thái hóa đơn" của AMIS (anh Quân chốt 16/10/2026: có hoá đơn thay thế / điều chỉnh thì
 * hoá đơn gốc bị XOÁ khỏi công nợ):
 *  - "Hóa đơn đã bị thay thế bởi hóa đơn số N"          -> SUPERSEDED: bản cũ, bỏ.
 *  - "Hóa đơn đã bị điều chỉnh [bởi hóa đơn số N, ...]" -> ADJUSTED_ORIGINAL: bản gốc, bỏ.
 *  - "Hoá đơn thay thế cho hóa đơn số N"                -> REPLACEMENT: hoá đơn mới ĐÚNG, nhập; xoá hoá đơn N.
 *  - "Hoá đơn điều chỉnh [cho hóa đơn số N]"            -> ADJUSTMENT: nhập nếu số tiền dương; xoá hoá đơn gốc N.
 * Trước đây mọi dòng có chữ "thay thế" đều bị bỏ -> mất cả hoá đơn thay thế đúng, tiền về khách trả theo số
 * hoá đơn mới không khớp được.
 */
export function classifyInvoiceStatus(statusRaw: string): { kind: InvoiceKind; refs: string[] } {
  const s = statusRaw.normalize("NFC");
  const refs = (s.match(/\d{4,8}/g) ?? []).map((n) => n.padStart(8, "0"));
  if (/đã bị thay thế/i.test(s)) return { kind: "SUPERSEDED", refs };
  if (/bị điều chỉnh/i.test(s)) return { kind: "ADJUSTED_ORIGINAL", refs };
  if (/thay thế cho/i.test(s)) return { kind: "REPLACEMENT", refs };
  if (/điều chỉnh/i.test(s)) return { kind: "ADJUSTMENT", refs };
  return { kind: "NORMAL", refs: [] };
}

/** Hoá đơn điều chỉnh ÂM (trả hàng / giảm giá) ghi rõ điều chỉnh cho hoá đơn nào: trừ số tiền đó vào hoá đơn gốc. */
export interface InvoiceReduction {
  customerCode: string;
  /** Số hoá đơn gốc bị giảm. */
  originalNumber: string;
  /** Số hoá đơn điều chỉnh (dùng làm dấu đã trừ, tránh trừ lại khi nhập lại file). */
  adjustmentNumber: string;
  /** Số tiền giảm (dương). */
  amount: number;
}

export interface ParseNewInvoicesResult {
  rows: ParsedNewInvoiceRow[];
  errors: { rowNumber: number; message: string }[];
  /** Hoá đơn gốc bị điều chỉnh âm: chưa có trong công nợ thì tạo (rồi trừ theo `reductions`), có rồi thì giữ nguyên. */
  reducedOriginals: ParsedNewInvoiceRow[];
  /** Số dòng bản cũ/bản gốc bị bỏ (SUPERSEDED + ADJUSTED_ORIGINAL). */
  skippedReplaced: number;
  removals: InvoiceRemoval[];
  skippedNonPkd1: number;
  /** Hoá đơn điều chỉnh số tiền 0 hoặc âm — không phải công nợ, không nhập. */
  skippedNonPositiveAdjustment: number;
  /** Điều chỉnh âm có số hoá đơn gốc: trừ vào hoá đơn gốc (hoá đơn gốc KHÔNG bị xoá) — anh Quân chốt 07/11/2026. */
  reductions: InvoiceReduction[];
  /** Điều chỉnh âm không ghi (hoặc ghi nhiều) hoá đơn gốc: không tự trừ được, Admin chỉnh tay. */
  unresolvedReductions: { customerCode: string; invoiceNumber: string; amount: number; refs: string[] }[];
  /** Mọi hoá đơn thay thế / điều chỉnh trong file (kể cả điều chỉnh âm/0 đồng) — ghi lại để gán nguyên nhân cho KPI Admin. */
  corrections: InvoiceCorrectionRow[];
  /** Số hoá đơn Hoàng Gia xuất cho Marukoh bị bỏ qua: công nợ Marukoh theo hoá đơn Marukoh bán cho Hongrun. */
  skippedResold: number;
}

/** Khách mà công nợ theo hoá đơn họ bán lại, không theo hoá đơn Hoàng Gia xuất (anh Quân chốt 03/12/2026). */
const RESOLD_CODE = "MARUKOH";

/**
 * Bảng kê hàng tháng "Marukoh xuất bán cho Hongrun": cột Ngày hóa đơn, Số hóa đơn, Số tiền, Tên công ty xuất, Tên công ty nhập.
 * Công nợ vẫn ghi tên MARUKOH. File không có hạn nợ: lấy cuối tháng thứ 2 sau tháng hoá đơn.
 */
function readResoldSheet(buffer: Buffer): ParseNewInvoicesResult | null {
  const { rows } = readSheet(buffer);
  const h = rows.findIndex((r) => r.includes(HEADERS.invoiceNumber) && r.includes("Tên công ty xuất"));
  if (h < 0) return null;
  const col = (label: string) => rows[h].indexOf(label);
  const [no, date, total, seller] = [HEADERS.invoiceNumber, HEADERS.invoiceDate, "Số tiền", "Tên công ty xuất"].map(col);
  if (date < 0 || total < 0) throw new DebtNewInvoicesParseError(`Bảng kê Marukoh thiếu cột "${HEADERS.invoiceDate}" hoặc "Số tiền".`);
  const result = emptyResult();
  rows.slice(h + 1).forEach((r, i) => {
    const number = String(r[no] ?? "").trim();
    if (!number) return;
    const rowNumber = h + i + 2;
    const sellerName = String(r[seller] ?? "").trim();
    const invoiceDate = parseExcelDate(r[date]);
    const originalAmount = parseNumber(r[total]);
    if (!/marukoh/i.test(sellerName) || !invoiceDate || !(originalAmount > 0)) {
      result.errors.push({ rowNumber, message: `Hoá đơn ${number}: cần công ty xuất là Marukoh, có ngày và số tiền dương` });
      return;
    }
    result.rows.push({
      rowNumber,
      customerCodeRaw: RESOLD_CODE,
      customerCode: RESOLD_CODE,
      customerName: sellerName,
      invoiceNumber: number.padStart(8, "0"),
      invoiceDate,
      originalAmount,
      amisEmployeeCode: null,
      invoiceStatusRaw: "",
      kind: "NORMAL",
      replaces: [],
      dueDate: new Date(invoiceDate.getFullYear(), invoiceDate.getMonth() + 3, 0),
    });
  });
  return result;
}

function emptyResult(): ParseNewInvoicesResult {
  return {
    rows: [],
    errors: [],
    reducedOriginals: [],
    skippedReplaced: 0,
    removals: [],
    skippedNonPkd1: 0,
    skippedNonPositiveAdjustment: 0,
    reductions: [],
    unresolvedReductions: [],
    corrections: [],
    skippedResold: 0,
  };
}

export interface InvoiceCorrectionRow {
  customerCode: string;
  customerName: string;
  invoiceNumber: string;
  invoiceDate: Date | null;
  kind: "REPLACEMENT" | "ADJUSTMENT";
  refs: string[];
  amount: number;
  statusRaw: string;
}

/**
 * File "Bảng kê hoá đơn đã sử dụng" xuất từ AMIS — có 3 dòng tiêu đề/tên tháng ở đầu sheet trước
 * khi tới dòng tiêu đề cột thật (khác hẳn cấu trúc file Công nợ gốc), nên phải tự dò dòng tiêu đề
 * (có ô "Số hóa đơn") thay vì giả định luôn ở dòng đầu.
 */
/**
 * Mẫu "Bảng kê chi tiết HĐ" (11/2026): mỗi dòng là 1 mặt hàng, sheet đầu không có mã khách. Gộp theo số hoá đơn thành đúng bố
 * cục cột của mẫu cũ. Cột ngay sau "Trạng thái HĐ" (không tiêu đề) là số hoá đơn gốc người dùng ghi thêm, ghép vào trạng thái.
 */
function readDetailSheet(buffer: Buffer): { rows: unknown[][]; rowNumbers: number[]; errors: ParseNewInvoicesResult["errors"] } | null {
  for (const name of listSheetNames(buffer)) {
    const { rows } = readSheet(buffer, name);
    const h = rows.findIndex((r) => r.includes(HEADERS.invoiceNumber) && r.includes("Tổng tiền TT"));
    if (h < 0) continue;
    const col = (label: string) => rows[h].indexOf(label);
    const [no, code, customer, date, total, status] = [HEADERS.invoiceNumber, HEADERS.customerCode, HEADERS.customerName, HEADERS.invoiceDate, "Tổng tiền TT", "Trạng thái HĐ"].map(col);
    if (code < 0 || status < 0) continue;

    const invoices = new Map<string, { rowNumber: number; codes: Set<string>; customer: unknown; date: unknown; total: number; status: string; ref: string }>();
    rows.slice(h + 1).forEach((r, i) => {
      const number = String(r[no] ?? "").trim();
      if (!number) return; // dòng tổng cộng, chữ ký
      const inv = invoices.get(number) ?? { rowNumber: h + i + 2, codes: new Set<string>(), customer: r[customer], date: r[date], total: 0, status: "", ref: "" };
      inv.codes.add(String(r[code] ?? "").trim());
      inv.total += parseNumber(r[total]);
      inv.status ||= String(r[status] ?? "").trim();
      inv.ref ||= String(r[status + 1] ?? "").trim();
      invoices.set(number, inv);
    });

    const out: unknown[][] = [[HEADERS.invoiceNumber, HEADERS.customerCode, HEADERS.customerName, HEADERS.invoiceDate, HEADERS.totalAmount, HEADERS.status]];
    const rowNumbers = [h + 1];
    const errors: ParseNewInvoicesResult["errors"] = [];
    for (const [number, inv] of invoices) {
      const [first] = inv.codes;
      if (inv.codes.size !== 1 || !first) {
        errors.push({ rowNumber: inv.rowNumber, message: `Hoá đơn ${number}: Mã khách hàng trống hoặc không thống nhất giữa các dòng` });
        continue;
      }
      const statusText = inv.ref ? `${inv.status} cho hóa đơn số ${inv.ref.padStart(8, "0")}` : inv.status;
      // Làm tròn 2 số lẻ để cộng dồn không sinh đuôi dấu phẩy động.
      out.push([number, first, inv.customer, inv.date, Math.round(inv.total * 100) / 100, statusText]);
      rowNumbers.push(inv.rowNumber);
    }
    return { rows: out, rowNumbers, errors };
  }
  return null;
}

export function parseDebtNewInvoicesExcel(buffer: Buffer): ParseNewInvoicesResult {
  const resold = readResoldSheet(buffer);
  if (resold) return resold;
  const detail = readDetailSheet(buffer);
  const allRows = detail?.rows ?? readSheet(buffer).rows;

  const headerRowIdx = allRows.findIndex((r) => r.some((cell) => String(cell ?? "").trim() === HEADERS.invoiceNumber));
  if (headerRowIdx === -1) {
    throw new DebtNewInvoicesParseError(`Không tìm thấy dòng tiêu đề (cần có cột "${HEADERS.invoiceNumber}").`);
  }
  const headers = allRows[headerRowIdx].map((h) => String(h ?? "").trim());
  const colOf = (label: string): number => headers.indexOf(label);
  const idx = {
    invoiceNumber: colOf(HEADERS.invoiceNumber),
    invoiceDate: colOf(HEADERS.invoiceDate),
    customerName: colOf(HEADERS.customerName),
    totalAmount: colOf(HEADERS.totalAmount),
    status: colOf(HEADERS.status),
    employeeCode: colOf(HEADERS.employeeCode),
    customerCode: colOf(HEADERS.customerCode),
  };
  if (idx.invoiceNumber === -1 || idx.totalAmount === -1 || idx.customerCode === -1) {
    throw new DebtNewInvoicesParseError(
      `File thiếu cột bắt buộc — cần có "${HEADERS.invoiceNumber}", "${HEADERS.totalAmount}", "${HEADERS.customerCode}".`
    );
  }

  const result = emptyResult();
  result.errors.push(...(detail?.errors ?? []));

  // Điều chỉnh ÂM (trả hàng): hoá đơn gốc "đã bị điều chỉnh" của nó phải được GIỮ và trừ tiền, không xoá (anh Quân chốt 07/11/2026).
  const negAdjNumbers = new Set<string>();
  const negAdjCustomers = new Set<string>();
  for (let i = headerRowIdx + 1; i < allRows.length; i++) {
    const row = allRows[i];
    const no = String(row[idx.invoiceNumber] ?? "").trim();
    const cc = debtCustomerCode(String(row[idx.customerCode] ?? "").trim());
    const st = idx.status >= 0 ? String(row[idx.status] ?? "").trim() : "";
    if (!no || !cc || classifyInvoiceStatus(st).kind !== "ADJUSTMENT") continue;
    if (parseNumber(row[idx.totalAmount]) < 0) {
      negAdjNumbers.add(no);
      negAdjCustomers.add(cc);
    }
  }

  for (let i = headerRowIdx + 1; i < allRows.length; i++) {
    const row = allRows[i];
    const rowNumber = detail?.rowNumbers[i] ?? i + 1; // 1-indexed Excel row
    const invoiceNumber = String(row[idx.invoiceNumber] ?? "").trim();
    const customerCodeRaw = String(row[idx.customerCode] ?? "").trim();
    if (!invoiceNumber && !customerCodeRaw) continue; // dòng trống, bỏ qua âm thầm

    if (customerCodeRaw && isNonPkd1Customer(customerCodeRaw)) {
      result.skippedNonPkd1++;
      continue;
    }

    const statusRaw = idx.status >= 0 ? String(row[idx.status] ?? "").trim() : "";
    const { kind, refs } = classifyInvoiceStatus(statusRaw);
    const customerCode = debtCustomerCode(customerCodeRaw);

    if (kind === "ADJUSTED_ORIGINAL") {
      // Gốc bị điều chỉnh bằng hoá đơn âm (trả hàng): giữ lại, số tiền được trừ theo hoá đơn điều chỉnh. Không ghi số điều chỉnh
      // thì coi là bị điều chỉnh âm nếu khách đó có hoá đơn điều chỉnh âm trong file.
      const reducedOnly = refs.length > 0 ? refs.every((n) => negAdjNumbers.has(n)) : negAdjCustomers.has(customerCode);
      if (reducedOnly) {
        const amount = parseNumber(row[idx.totalAmount]);
        if (invoiceNumber && customerCode && amount > 0) {
          result.reducedOriginals.push({
            rowNumber,
            customerCodeRaw,
            customerCode,
            customerName: idx.customerName >= 0 ? String(row[idx.customerName] ?? "").trim() : "",
            invoiceNumber,
            invoiceDate: idx.invoiceDate >= 0 ? parseExcelDate(row[idx.invoiceDate]) : null,
            originalAmount: amount,
            amisEmployeeCode: idx.employeeCode >= 0 ? String(row[idx.employeeCode] ?? "").trim() || null : null,
            invoiceStatusRaw: statusRaw,
            kind,
            replaces: [],
          });
        }
        result.skippedReplaced++;
        continue;
      }
    }

    if (kind === "SUPERSEDED" || kind === "ADJUSTED_ORIGINAL") {
      // Bản cũ/bản gốc: không nhập; nếu đã lỡ nhập từ trước thì xoá.
      if (invoiceNumber && customerCode) {
        result.removals.push({
          customerCode,
          invoiceNumber,
          reason: kind === "SUPERSEDED" ? "REPLACED" : "ADJUSTED",
          replacedBy: refs.length === 1 && refs[0] !== invoiceNumber ? refs[0] : null,
        });
      }
      result.skippedReplaced++;
      continue;
    }

    if (!invoiceNumber) {
      result.errors.push({ rowNumber, message: "Thiếu Số hóa đơn" });
      continue;
    }
    if (!customerCodeRaw) {
      result.errors.push({ rowNumber, message: "Thiếu Mã khách hàng" });
      continue;
    }
    const originalAmount = parseNumber(row[idx.totalAmount]);

    const replaces = (kind === "REPLACEMENT" || kind === "ADJUSTMENT" ? refs : []).filter((n) => n !== invoiceNumber);
    if (kind === "REPLACEMENT" || kind === "ADJUSTMENT") {
      result.corrections.push({
        customerCode,
        customerName: idx.customerName >= 0 ? String(row[idx.customerName] ?? "").trim() : "",
        invoiceNumber,
        invoiceDate: idx.invoiceDate >= 0 ? parseExcelDate(row[idx.invoiceDate]) : null,
        kind,
        refs: replaces,
        amount: originalAmount || 0,
        statusRaw,
      });
    }
    const removalReason = kind === "REPLACEMENT" ? "REPLACED" : "ADJUSTED";

    if (kind === "ADJUSTMENT" && !(originalAmount > 0)) {
      // Điều chỉnh giảm/0 đồng: không phải khoản phải thu, không nhập.
      if (originalAmount < 0) {
        // Trả hàng / giảm giá: ghi rõ 1 hoá đơn gốc thì trừ vào hoá đơn đó; không thì để Admin chỉnh tay (hoá đơn gốc giữ nguyên).
        if (replaces.length === 1) {
          result.reductions.push({ customerCode, originalNumber: replaces[0], adjustmentNumber: invoiceNumber, amount: -originalAmount });
        } else {
          result.unresolvedReductions.push({ customerCode, invoiceNumber, amount: -originalAmount, refs: replaces });
        }
      } else {
        // 0 đồng (đổi tên/sửa thông tin): giữ quy tắc cũ, hoá đơn gốc vẫn xoá.
        for (const n of replaces) result.removals.push({ customerCode, invoiceNumber: n, reason: removalReason, replacedBy: null });
      }
      result.skippedNonPositiveAdjustment++;
      continue;
    }
    if (!originalAmount) {
      result.errors.push({ rowNumber, message: "Thiếu hoặc sai Tổng tiền quy đổi" });
      continue;
    }

    for (const n of replaces) result.removals.push({ customerCode, invoiceNumber: n, reason: removalReason, replacedBy: invoiceNumber });
    result.rows.push({
      rowNumber,
      customerCodeRaw,
      customerCode,
      customerName: idx.customerName >= 0 ? String(row[idx.customerName] ?? "").trim() : "",
      invoiceNumber,
      invoiceDate: idx.invoiceDate >= 0 ? parseExcelDate(row[idx.invoiceDate]) : null,
      originalAmount,
      amisEmployeeCode: idx.employeeCode >= 0 ? String(row[idx.employeeCode] ?? "").trim() || null : null,
      invoiceStatusRaw: statusRaw,
      kind,
      replaces,
    });
  }

  // Hoá đơn Hoàng Gia xuất cho Marukoh không vào công nợ, và không được xoá/trừ vào hoá đơn Marukoh bán cho Hongrun trùng số.
  // `corrections` giữ nguyên: vẫn là hoá đơn thay thế/điều chỉnh của Hoàng Gia (KPI Admin).
  const keep = (x: { customerCode: string }) => x.customerCode !== RESOLD_CODE;
  result.skippedResold = result.rows.filter((r) => !keep(r)).length;
  result.rows = result.rows.filter(keep);
  result.reducedOriginals = result.reducedOriginals.filter(keep);
  result.removals = result.removals.filter(keep);
  result.reductions = result.reductions.filter(keep);
  result.unresolvedReductions = result.unresolvedReductions.filter(keep);

  return result;
}
