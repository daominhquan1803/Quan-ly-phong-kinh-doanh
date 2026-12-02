import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { parseDebtPaymentsExcel, extractInvoiceNumbersFromDescription } from "./debt-payments-parser";

function makeBuffer(rows: (string | number)[][]): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Sheet1");
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
}

describe("parseDebtPaymentsExcel", () => {
  // Đúng cấu trúc file thật "Tiền về" — KHÔNG có dòng tiêu đề, 2 dòng trống đầu, 7 cột: Ngày, Mã
  // KH, Tên KH, Mô tả, Số tiền, (trống), Ghi chú. Bug thật đã gặp: nhầm cột do tin theo cách
  // markitdown hiển thị "Unnamed: 0..7" (8 cột, có 1 cột trống đầu ảo) thay vì đọc thẳng file gốc
  // chỉ có 7 cột thật — khiến TOÀN BỘ dòng bị lỗi "Thiếu hoặc sai số tiền" khi đọc bằng xlsx thật.
  const rows: (string | number)[][] = [
    ["", "", "", "", "", "", ""],
    [
      "2026-09-04",
      "E.JNC FILTER",
      "CÔNG TY TNHH JNC FILTER VIỆT NAM",
      "Thu tiền khách hàng CÔNG TY TNHH JNC FILTER VIỆT NAM theo hóa đơn 00002337",
      1944000,
      "",
      "",
    ],
    ["2026-09-04", "C.NCL", "Công ty CP Thương mại NCL", "Đặt cọc, không rõ hoá đơn", 6264000, "", ""],
  ];

  it("đọc đúng cột theo cấu trúc file thật (không dòng tiêu đề)", () => {
    const { rows: parsed, errors } = parseDebtPaymentsExcel(makeBuffer(rows));
    expect(errors).toHaveLength(0);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].customerCodeRaw).toBe("E.JNC FILTER");
    expect(parsed[0].customerCode).toBe("JNC FILTER");
    expect(parsed[0].amount).toBe(1944000);
    expect(parsed[0].candidateInvoiceNumbers).toEqual(["00002337"]);
    expect(parsed[1].amount).toBe(6264000);
    expect(parsed[1].candidateInvoiceNumbers).toEqual([]);
  });
});

describe("parseDebtPaymentsExcel — file THU TIEN BAN HANG có dòng tiêu đề + cột STT (11/2026)", () => {
  const rows: (string | number)[][] = [
    ["", "", "", "", "", 529068543, "", ""],
    ["STT", "NGÀY HẠCH TOÁN", "MÃ ĐỐI TƯỢNG", "ĐỐI TƯỢNG", "Diễn giải", "SỐ TIỀN", "Tháng", "NVKD"],
    ["", "2026-11-01", "CAUVONGVIET", "Công ty TNHH Cầu Vồng Việt", "Thu tiền khách hàng Công ty TNHH Cầu Vồng Việt theo hóa đơn 00003222", 4590000, 11, "Ngô Thanh Tùng"],
    ["", "2026-11-02", "V.MP-QUANGXANH", "CÔNG TY TNHH DƯỢC MỸ PHẨM QUANG XANH", "IBBIZ6088193311.CT TNHH DUOC MY PHAM QUANG XANH chuyen tien HOANG GIA", 23124744, 11, "Đào Minh Quân"],
  ];

  it("đọc cột theo tên tiêu đề: số tiền lấy từ SỐ TIỀN, không đọc nhầm số trong Diễn giải; bỏ dòng tổng và dòng tiêu đề", () => {
    const { rows: parsed, errors } = parseDebtPaymentsExcel(makeBuffer(rows));
    expect(errors).toEqual([]);
    expect(parsed.map((p) => p.amount)).toEqual([4590000, 23124744]);
    expect(parsed[0]).toMatchObject({ customerCode: "CAUVONGVIET", customerName: "Công ty TNHH Cầu Vồng Việt", candidateInvoiceNumbers: ["00003222"] });
    expect(parsed[0].paymentDate?.getFullYear()).toBe(2026);
    expect(parsed[1].customerCode).toBe("MP-QUANGXANH");
    expect(parsed[1].note).toBeNull();
  });
});

describe("parseDebtPaymentsExcel — mẫu MISA tiêu đề 2 dòng, và mẫu lạ", () => {
  const head = ["Tên nhóm khách hàng ", "Mã khách hàng", "Tên khách hàng", "Ngày hạch toán", "Số chứng từ", "Diễn giải", "TK công nợ", "TK đối ứng", ""];
  const rows: (string | number)[][] = [
    head,
    ["", "", "", "", "", "", "", "", "Có"],
    ["Ngô Thanh Tùng", "CAUVONGVIET", "Cầu Vồng Việt", 46327, "NTTK01485", "Thu tiền theo hóa đơn 00003222", "131", "112105", 4590000],
    ["Ngô Thanh Tùng", "CAUVONGVIET", "Cầu Vồng Việt", 46327, "BTL001", "Hàng bán trả lại", "131", "5212", 100000],
    ["Tổng cộng", "", "", "", "", "", "", "", 4690000],
  ];

  it("lấy tiền ở cột Có, bỏ dòng tổng, loại dòng không qua quỹ/ngân hàng", () => {
    const { rows: parsed, errors } = parseDebtPaymentsExcel(makeBuffer(rows));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ amount: 4590000, customerCode: "CAUVONGVIET", candidateInvoiceNumbers: ["00003222"] });
    expect(parsed[0].paymentDate?.getDate()).toBe(1);
    expect(errors.map((e) => e.rowNumber)).toEqual([4]);
  });

  it("mẫu không nhận ra -> báo lỗi, không đoán cột", () => {
    expect(() => parseDebtPaymentsExcel(makeBuffer([["NVKD", "Mã", "Tên", 46327, "NTTK01485", "x"]]))).toThrow("Không nhận ra mẫu");
  });
});

describe("sourceHash chống trùng", () => {
  const rows: (string | number)[][] = [
    ["2026-09-04", "E.JNC FILTER", "CÔNG TY TNHH JNC FILTER VIỆT NAM", "theo hóa đơn 00002337", 1944000, "", ""],
    ["2026-09-04", "C.NCL", "Công ty CP Thương mại NCL", "Đặt cọc", 6264000, "", ""],
  ];

  it("cùng nội dung dòng (up lại đúng file) -> sourceHash giống hệt nhau", () => {
    const first = parseDebtPaymentsExcel(makeBuffer(rows)).rows;
    const second = parseDebtPaymentsExcel(makeBuffer(rows)).rows;
    expect(first[0].sourceHash).toBe(second[0].sourceHash);
    expect(first[1].sourceHash).toBe(second[1].sourceHash);
  });

  it("2 dòng khác nội dung -> sourceHash khác nhau", () => {
    const parsed = parseDebtPaymentsExcel(makeBuffer(rows)).rows;
    expect(parsed[0].sourceHash).not.toBe(parsed[1].sourceHash);
  });
});

describe("extractInvoiceNumbersFromDescription", () => {
  it("tìm 1 số hoá đơn sau cụm 'hóa đơn'", () => {
    expect(extractInvoiceNumbersFromDescription("Thu tiền theo hóa đơn 00002337")).toEqual(["00002337"]);
  });

  it("tìm nhiều số hoá đơn cách nhau bởi dấu phẩy", () => {
    expect(extractInvoiceNumbersFromDescription("Thu tiền theo hóa đơn 00001974, 00002081")).toEqual([
      "00001974",
      "00002081",
    ]);
  });

  it("nhận viết tắt HĐ / HD / inv (nội dung thật của khách)", () => {
    expect(extractInvoiceNumbersFromDescription("CÔNG TY CỔ PHẦN TRÀNG THI thanh toán nợ tiền mua hàng theo HĐ số 00002298")).toEqual(["00002298"]);
    expect(extractInvoiceNumbersFromDescription("Công ty TNHH Cầu Vồng Việt TT cho cty Hoang Gia HD 2148")).toEqual(["00002148"]);
    expect(extractInvoiceNumbersFromDescription("TT inv 2021 va 2022")).toEqual(["00002021", "00002022"]);
    expect(extractInvoiceNumbersFromDescription("thanh toan HD2148")).toEqual(["00002148"]);
    expect(extractInvoiceNumbersFromDescription("hoa don so: 1189")).toEqual(["00001189"]);
  });

  it("không lấy nhầm: từ khác bắt đầu bằng 'hd' (HDSD), số trong ngày tháng, số sau từ khác", () => {
    expect(extractInvoiceNumbersFromDescription("TU 30 PT GT DON HANG SO 56 XNDH 2026 TRANG THI HG VV MUA TO HDSD")).toEqual([]);
    expect(extractInvoiceNumbersFromDescription("thanh toan hoa don 00002972 ngay 10/10/2026")).toEqual(["00002972"]);
    expect(extractInvoiceNumbersFromDescription("thanh toan hoa don thang 10/2026 theo PO 4500012345")).toEqual([]);
    expect(extractInvoiceNumbersFromDescription("hoa don 00002972 PO 4500012345")).toEqual(["00002972"]);
  });

  it("danh sách số cách nhau dấu phẩy / & / khoảng trắng; nội dung viết hoa + có dấu (kể cả dạng tổ hợp)", () => {
    expect(extractInvoiceNumbersFromDescription("HOÁ ĐƠN 2532 & 2531, 2618")).toEqual(["00002532", "00002531", "00002618"]);
    expect(extractInvoiceNumbersFromDescription("hóa đơn 00002532 00002531")).toEqual(["00002532", "00002531"]);
    expect(extractInvoiceNumbersFromDescription("hóa đơn 2021".normalize("NFD"))).toEqual(["00002021"]);
  });

  it("đệm về đủ 8 chữ số khi số hoá đơn viết ngắn", () => {
    expect(extractInvoiceNumbersFromDescription("tt tien in tem hoa don 651,2202,2093")).toEqual([
      "00000651",
      "00002202",
      "00002093",
    ]);
  });

  it("không có cụm hoá đơn -> mảng rỗng", () => {
    expect(extractInvoiceNumbersFromDescription("VNPTTech 201 25 Thanh toan 100 gia tri PO sau giao hang")).toEqual([]);
  });
});

describe("mã theo dõi chung của công nợ", () => {
  it("tiền của Right Source (mã LEOTECH) tính cho LEOTECH-VN", () => {
    const row = (code: string) => ["2026-11-27", code, "Khách", "Thu tiền", 1000, "", ""];
    const { rows } = parseDebtPaymentsExcel(makeBuffer([row("E.LEOTECH"), row("LEOTECH-VN"), row("LEOTECH-HN")]));
    expect(rows.map((r) => r.customerCode)).toEqual(["LEOTECH-VN", "LEOTECH-VN", "LEOTECH-HN"]);
  });

  it("mã ghi khác mã hoá đơn của cùng khách được gộp về mã hoá đơn", () => {
    const row = (code: string) => ["2026-11-27", code, "Khách", "Thu tiền", 1000, "", ""];
    const { rows } = parseDebtPaymentsExcel(makeBuffer([row("HONGRUN"), row("DUY HA"), row("ZONSEN"), row("SAMSUNG VN"), row("HYX INDUSTRIAL")]));
    expect(rows.map((r) => r.customerCode)).toEqual(["MARUKOH", "DUYHA", "ZONGSHEN", "SAMSUNGELECTRONICS", "INDUSTRIAL"]);
  });

  it("dòng tổng chỉ có số tiền (không mã khách, không diễn giải) không bị nhận là tiền về", () => {
    const { rows, errors } = parseDebtPaymentsExcel(
      makeBuffer([["", "", "", "", 78742800, "", ""], ["2026-11-27", "ZONSEN", "Khách", "Thu tiền", 1000, "", ""]]),
    );
    expect(errors).toEqual([]);
    expect(rows.map((r) => r.amount)).toEqual([1000]);
  });
});
