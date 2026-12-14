/**
 * Mã khách hàng ghi KHÔNG nhất quán giữa 3 nguồn dữ liệu Công nợ — file gốc "Công nợ.xlsx" ghi mã
 * trần (vd "ADTEC", "BAOBISONGLAM"), file hoá đơn AMIS và file "Tiền về" lại có thể có 1 tiền tố
 * chữ cái + dấu chấm (vd "V.BAOBISONGLAM", "C.OT-VN") hoặc dấu chấm cuối (vd "MARUKOH."), và đôi
 * khi không có tiền tố (vd "ASEAN"). Hàm này chuẩn hoá về 1 dạng chung để so khớp 3 nguồn.
 *
 * Giữ bản ĐỘC LẬP (không re-export từ "@hoanggia/db", dù packages/db/src/customer-match.ts có
 * cùng logic cho scripts/) — nhiều test ở đây mock trọn module "@hoanggia/db" thành
 * `{ prisma: ... }`, re-export qua đó sẽ thành undefined và vỡ test.
 */
/**
 * Khách KHÔNG thuộc phòng (anh Quân chốt 16/10/2026): hoá đơn của họ có trong file AMIS nhưng không đưa vào
 * công nợ của phòng. Mã đã chuẩn hoá (xem normalizeCustomerCode). Muốn thêm/bớt: sửa danh sách này.
 */
export const NON_PKD1_CUSTOMERS: readonly string[] = ["INTERPLEX-HN", "PAVICO", "AVI1", "DONGSONGXANH", "HOANGLONG", "PB-GLOBAL"];

export function isNonPkd1Customer(raw: string | null | undefined): boolean {
  return NON_PKD1_CUSTOMERS.includes(normalizeCustomerCode(raw));
}

/** Mã theo dõi công nợ chung: đơn đặt bởi Leotech Việt Nam, xuất hoá đơn và thanh toán bởi Right Source (mã LEOTECH) —
 * anh Quân chốt 01/12/2026. Dùng khi ĐỌC file công nợ / tiền về. */
const DEBT_CODE_ALIASES: Record<string, string> = {
  LEOTECH: "LEOTECH-VN",
  // File Tiền về ghi mã khác mã trên hoá đơn AMIS của cùng 1 khách — gộp về mã hoá đơn (anh Quân chốt 02/12/2026).
  HONGRUN: "MARUKOH", // Hongrun thanh toán thay Marukoh
  "DUY HA": "DUYHA",
  "HYX INDUSTRIAL": "INDUSTRIAL",
  "SAMSUNG VN": "SAMSUNGELECTRONICS",
  ZONSEN: "ZONGSHEN",
  NAMSONPHUTHO: "NAMSONPT", // file hoá đơn T10/2026 ghi mã khác file công nợ gốc và Tiền về
};

export function debtCustomerCode(raw: string | null | undefined): string {
  const code = normalizeCustomerCode(raw);
  return DEBT_CODE_ALIASES[code] ?? code;
}

export function normalizeCustomerCode(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .toUpperCase()
    .replace(/^[A-Z]\.(?=.)/, "") // bỏ tiền tố "X." (1 chữ cái + dấu chấm) ở đầu, nếu có nội dung sau đó
    .replace(/\.+$/, "") // bỏ dấu chấm cuối
    .trim();
}
