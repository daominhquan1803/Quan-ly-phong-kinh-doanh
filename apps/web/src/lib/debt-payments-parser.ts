import { createHash } from "crypto";
import { readSheet, parseExcelDate, parseNumber } from "./excel-parser";
import { normalizeCustomerCode } from "./debt-customer-match";
import { paymentDescKey } from "./debt-payment-dedupe";

export interface ParsedPaymentRow {
  rowNumber: number;
  paymentDate: Date | null;
  customerCodeRaw: string | null;
  customerCode: string | null;
  customerName: string | null;
  rawDescription: string | null;
  amount: number;
  note: string | null;
  // Số hoá đơn tìm thấy trong mô tả giao dịch (vd "...theo hóa đơn 00001974, 00002081") — đã
  // chuẩn hoá về dạng 8 chữ số (đệm 0 phía trước) để so khớp với DebtInvoice.invoiceNumber. Dùng
  // làm ưu tiên khớp #1 khi ghi nhận thanh toán, xem apps/web/src/app/api/debt/import/payments.
  candidateInvoiceNumbers: string[];
  // Khoá chống trùng khi up lại đúng file (hoặc file có dòng lặp) — hash nội dung dòng, xem
  // DebtPayment.sourceHash trong schema.prisma để biết lý do và đánh đổi của cách làm này.
  sourceHash: string;
}

function computeSourceHash(fields: { paymentDate: Date | null; customerCode: string | null; amount: number; rawDescription: string | null }): string {
  const key = [
    fields.paymentDate ? fields.paymentDate.toISOString() : "",
    fields.customerCode ?? "",
    fields.amount,
    fields.rawDescription ?? "",
  ].join("|");
  return createHash("sha256").update(key).digest("hex");
}

interface ColMap {
  date: number;
  customerCode: number;
  customerName: number;
  description: number;
  amount: number;
  note: number;
  // Chỉ có ở mẫu MISA: tài khoản đối ứng, để loại dòng không phải tiền vào quỹ/ngân hàng.
  contra?: number;
}

/** Cột trong file "Tiền về" kiểu cũ không có dòng tiêu đề — vị trí cột cố định theo mẫu thật: Ngày, Mã
 * khách hàng, Tên khách hàng, Mô tả giao dịch, Số tiền, (cột trống), Ghi chú. */
const LEGACY_COLS: ColMap = { date: 0, customerCode: 1, customerName: 2, description: 3, amount: 4, note: 6 };

/** File "THU TIEN BAN HANG" kiểu mới CÓ dòng tiêu đề và cột STT ở đầu (STT, NGÀY HẠCH TOÁN, MÃ ĐỐI TƯỢNG, ĐỐI TƯỢNG, Diễn giải,
 * SỐ TIỀN, Tháng, NVKD), phía trên còn 1 dòng tổng. Đọc theo vị trí cố định của file cũ thì cột "Diễn giải" bị đọc thành số tiền
 * (số trong mô tả, vd 3.222 từ "hóa đơn 00003222") và ngày trống — nên dò dòng tiêu đề và lấy cột theo tên. */
function detectHeader(rows: unknown[][]): { headerIdx: number; cols: ColMap } | null {
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const labels = rows[i].map((c) => paymentDescKey(String(c ?? "")));
    const find = (...names: string[]) => labels.findIndex((l) => names.includes(l));
    let amount = find("so tien");
    let contra: number | undefined;
    // Mẫu MISA "Chi tiết công nợ phải thu": tiêu đề 2 dòng, tiền về là cột "Có" ở dòng dưới.
    if (amount < 0 && find("tk doi ung") >= 0) {
      amount = (rows[i + 1] ?? []).findIndex((c) => paymentDescKey(String(c ?? "")) === "co");
      contra = find("tk doi ung");
    }
    const description = find("dien giai", "mo ta", "noi dung");
    const customerCode = find("ma doi tuong", "ma khach hang", "ma kh");
    const date = find("ngay hach toan", "ngay", "ngay thu");
    if (amount >= 0 && description >= 0 && customerCode >= 0 && date >= 0) {
      return { headerIdx: i, cols: { date, customerCode, customerName: find("doi tuong", "ten khach hang", "ten kh"), description, amount, note: find("ghi chu"), contra } };
    }
  }
  return null;
}

const INVOICE_KEYWORD = /(?<![a-z0-9])(?:hoa don|hdon|hd|inv|invoice)(?![a-z])|(?<![a-z0-9])hd(?=\d)/g;

/** Tìm các số hoá đơn nhắc tới trong mô tả giao dịch. Nhận cả viết tắt ("HĐ số 00002298", "HD 2148", "inv 123") và
 * danh sách số cách nhau dấu phẩy/&/+/"và" ("hóa đơn 651,2202,2093"). Chỉ lấy dãy số NGAY SAU từ khoá, bỏ số trong ngày
 * tháng ("hóa đơn 10/2026"). Khách hay ghi 4 số cuối ("2021") nên đệm về 8 chữ số ("00002021"); khi so khớp dùng
 * `invoiceKey` (bỏ số 0 đầu) nên hoá đơn 7 chữ số cũ trong app vẫn khớp. */
export function extractInvoiceNumbersFromDescription(description: string | null): string[] {
  if (!description) return [];
  const t = paymentDescKey(description); // bỏ dấu + hạ chữ thường, GIỮ dấu phẩy/chấm (normalizeVN xoá hết nên không dùng)
  const results: string[] = [];
  for (const m of t.matchAll(INVOICE_KEYWORD)) {
    let pos = (m.index ?? 0) + m[0].length;
    pos += (t.slice(pos).match(/^\s*(?:so|no|number)?\s*[:#.\-]?\s*/) ?? [""])[0].length;
    for (;;) {
      const num = t.slice(pos).match(/^\d{2,8}(?!\d)/);
      if (!num) break;
      pos += num[0].length;
      if (/^[\/.]\d/.test(t.slice(pos))) break; // "10/2026", "12.5": ngày tháng/số thập phân, không phải số hoá đơn
      results.push(num[0].padStart(8, "0"));
      const sep = t.slice(pos).match(/^(?:\s*[,;&+]\s*|\s+(?:va|and)\s+|\s+(?=\d{4,8}(?!\d)))/);
      if (!sep) break;
      pos += sep[0].length;
    }
  }
  return Array.from(new Set(results));
}

export class DebtPaymentsParseError extends Error {}

export function parseDebtPaymentsExcel(buffer: Buffer): { rows: ParsedPaymentRow[]; errors: { rowNumber: number; message: string }[] } {
  const { rows } = readSheet(buffer);
  // Không có dòng tiêu đề thật — cột không có tên (Unnamed: 0..7), đọc thẳng từ dòng đầu.
  const result: { rows: ParsedPaymentRow[]; errors: { rowNumber: number; message: string }[] } = { rows: [], errors: [] };

  const header = detectHeader(rows);
  const COL = header?.cols ?? LEGACY_COLS;
  // Không thấy tiêu đề thì chỉ nhận đúng mẫu cũ (có ngày, mô tả chữ, số tiền thuần số). Mẫu lạ mà đọc theo vị trí cố định sẽ
  // ra số tiền sai (thấy thật: số chứng từ "NTTK01485" thành 1.485đ).
  const looksLegacy = (r: unknown[]) =>
    parseExcelDate(r[LEGACY_COLS.date]) !== null &&
    typeof r[LEGACY_COLS.description] === "string" &&
    /^[\d.,\s]+$/.test(String(r[LEGACY_COLS.amount] ?? ""));
  if (!header && !rows.some(looksLegacy)) {
    throw new DebtPaymentsParseError("Không nhận ra mẫu file Tiền về. Cần dòng tiêu đề có: Ngày hạch toán, Mã khách hàng, Diễn giải, Số tiền (hoặc cột Có).");
  }
  const cell = (row: unknown[], col: number) => (col >= 0 ? row[col] : undefined);

  rows.forEach((row, i) => {
    if (header && i <= header.headerIdx) return; // dòng tổng phía trên + dòng tiêu đề
    const rowNumber = i + 1;
    const amount = parseNumber(row[COL.amount]);
    const customerCodeRaw = String(row[COL.customerCode] ?? "").trim() || null;
    const description = String(row[COL.description] ?? "").trim() || null;
    if (!amount && !customerCodeRaw && !description) return; // dòng trống, bỏ qua âm thầm
    if (!customerCodeRaw && !description && paymentDescKey(String(row[0] ?? "")).startsWith("tong")) return; // dòng tổng cộng cuối file

    if (!amount) {
      result.errors.push({ rowNumber, message: "Thiếu hoặc sai số tiền" });
      return;
    }

    const contra = COL.contra === undefined ? "" : String(row[COL.contra] ?? "").trim();
    if (contra && !contra.startsWith("11")) {
      result.errors.push({ rowNumber, message: `TK đối ứng ${contra} không phải tiền mặt/ngân hàng` });
      return;
    }

    const paymentDate = parseExcelDate(row[COL.date]);
    // Ngày tiền về ở tương lai = đọc sai (thấy thật: 2027, 2028, 2029) -> báo lỗi để sửa file, không ghi vào hệ thống.
    if (paymentDate && paymentDate.getTime() > Date.now() + 7 * 86_400_000) {
      const d = paymentDate;
      result.errors.push({
        rowNumber,
        message: `Ngày tiền về ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()} ở tương lai — kiểm tra lại ô ngày trong file`,
      });
      return;
    }
    const customerCode = customerCodeRaw ? normalizeCustomerCode(customerCodeRaw) : null;
    result.rows.push({
      rowNumber,
      paymentDate,
      customerCodeRaw,
      customerCode,
      customerName: String(cell(row, COL.customerName) ?? "").trim() || null,
      rawDescription: description,
      amount,
      note: String(cell(row, COL.note) ?? "").trim() || null,
      candidateInvoiceNumbers: extractInvoiceNumbersFromDescription(description),
      sourceHash: computeSourceHash({ paymentDate, customerCode, amount, rawDescription: description }),
    });
  });

  return result;
}
