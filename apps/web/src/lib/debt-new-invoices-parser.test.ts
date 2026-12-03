import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { classifyInvoiceStatus, parseDebtNewInvoicesExcel } from "./debt-new-invoices-parser";
import { isFuzzyDuplicate, isSameCustomerTransaction, paymentDescKey } from "./debt-payment-dedupe";

describe("classifyInvoiceStatus", () => {
  it("phân loại đúng các trạng thái thật của AMIS (T8-T9/2026)", () => {
    expect(classifyInvoiceStatus("Hoá đơn mới").kind).toBe("NORMAL");
    expect(classifyInvoiceStatus("Hóa đơn đã bị thay thế bởi hóa đơn số 00002617")).toEqual({ kind: "SUPERSEDED", refs: ["00002617"] });
    expect(classifyInvoiceStatus("Hoá đơn thay thế cho hóa đơn số 00002625")).toEqual({ kind: "REPLACEMENT", refs: ["00002625"] });
    expect(classifyInvoiceStatus("Hoá đơn điều chỉnh cho hóa đơn số 00002472")).toEqual({ kind: "ADJUSTMENT", refs: ["00002472"] });
    expect(classifyInvoiceStatus("Hoá đơn điều chỉnh cho hóa đơn  số 00000865").refs).toEqual(["00000865"]); // 2 dấu cách như file thật
    expect(classifyInvoiceStatus("Hoá đơn điều chỉnh").kind).toBe("ADJUSTMENT");
    expect(classifyInvoiceStatus("Hóa đơn đã bị điều chỉnh bởi hóa đơn số 00002800, 00003049, 00003050")).toEqual({
      kind: "ADJUSTED_ORIGINAL",
      refs: ["00002800", "00003049", "00003050"],
    });
    expect(classifyInvoiceStatus("Hóa đơn đã bị điều chỉnh").kind).toBe("ADJUSTED_ORIGINAL");
    expect(classifyInvoiceStatus("Hoá đơn bị điều chỉnh").kind).toBe("ADJUSTED_ORIGINAL");
  });
});

const sheetBuffer = (rows: unknown[][]): Buffer => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "S");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
};

describe("parseDebtNewInvoicesExcel — công nợ Marukoh theo hoá đơn bán cho Hongrun", () => {
  it("đọc bảng kê Marukoh xuất Hongrun: ghi mã MARUKOH, hạn cuối tháng thứ 2", () => {
    const r = parseDebtNewInvoicesExcel(
      sheetBuffer([
        ["Ngày hóa đơn", "Số hóa đơn", "Số tiền", "Tên công ty xuất", "Tên công ty nhập"],
        ["09/09/2026", "00000012", 55320000, "CÔNG TY TNHH MARUKOH PAPER VIỆT NAM", "HONGRUN"],
      ])
    );
    expect(r.errors).toEqual([]);
    expect(r.rows).toMatchObject([{ customerCode: "MARUKOH", invoiceNumber: "00000012", originalAmount: 55320000 }]);
    expect(r.rows[0].dueDate).toEqual(new Date(2026, 10, 30));
  });

  it("bảng kê Hoàng Gia: bỏ hoá đơn xuất cho Marukoh, kể cả xoá hoá đơn cũ; giữ khách khác và corrections", () => {
    const r = parseDebtNewInvoicesExcel(
      sheetBuffer([
        ["Số hóa đơn", "Mã khách hàng", "Tổng tiền quy đổi", "Trạng thái hóa đơn"],
        ["00004000", "MARUKOH.", 100, "Hoá đơn thay thế cho hóa đơn số 00000012"],
        ["00004001", "C.OT-VN", 200, "Hoá đơn mới"],
      ])
    );
    expect(r.rows.map((x) => x.customerCode)).toEqual(["OT-VN"]);
    expect(r.removals).toEqual([]);
    expect(r.skippedResold).toBe(1);
    expect(r.corrections).toHaveLength(1);
  });
});

describe("parseDebtNewInvoicesExcel — mẫu bảng kê chi tiết (T11/2026)", () => {
  const line = (no: string, code: string, total: number, status: string, ref: string | number = "") => [no, "02/11/2026", code, "Khách", total, status, ref];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Số hóa đơn", "Tổng tiền quy đổi"], ["00000001", 300]]), "Tổng");
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Số hóa đơn", "Ngày hóa đơn", "Mã khách hàng", "Tên khách hàng", "Tổng tiền TT", "Trạng thái HĐ"],
      line("00000001", "C.ABC", 100, "Hoá đơn mới"),
      line("00000001", "C.ABC", 200, "Hoá đơn mới"),
      line("00000002", "C.ABC", 1000, "Hóa đơn đã bị điều chỉnh"),
      line("00000003", "C.ABC", -400, "Hoá đơn điều chỉnh", 2),
      line("00000005", "C.XYZ", 500, "Hoá đơn thay thế", 4),
      line("00000006", "", 10, "Hoá đơn mới"),
      line("00000006", "Nguyễn A", 10, "Hoá đơn mới"),
      ["", "", "", "", 1420],
    ]),
    "Chi tiết"
  );
  const r = parseDebtNewInvoicesExcel(Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })));

  it("gộp theo số hoá đơn, lấy số hoá đơn gốc ở cột sau trạng thái", () => {
    expect(r.rows.map((x) => [x.invoiceNumber, x.originalAmount])).toEqual([["00000001", 300], ["00000005", 500]]);
    expect(r.reductions).toEqual([{ customerCode: "ABC", originalNumber: "00000002", adjustmentNumber: "00000003", amount: 400 }]);
    expect(r.removals.map((x) => [x.invoiceNumber, x.replacedBy])).toEqual([["00000004", "00000005"]]);
  });

  it("giữ hoá đơn gốc bị điều chỉnh để tạo nếu chưa có; báo lỗi hoá đơn sai mã khách", () => {
    expect(r.reducedOriginals.map((x) => [x.invoiceNumber, x.originalAmount])).toEqual([["00000002", 1000]]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].message).toContain("00000006");
  });
});

function sheet(rows: (string | number)[][]): Buffer {
  const ws = XLSX.utils.aoa_to_sheet([
    ["BẢNG KÊ HOÁ ĐƠN ĐÃ SỬ DỤNG"],
    ["Tháng 9 năm 2026"],
    [],
    ["Số hóa đơn", "Ngày hóa đơn", "Tên khách hàng", "Tổng tiền quy đổi", "Trạng thái hóa đơn", "Mã nhân viên", "Mã khách hàng"],
    ...rows,
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "S");
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
}

describe("parseDebtNewInvoicesExcel — thay thế / điều chỉnh / khách ngoài phòng", () => {
  const r = parseDebtNewInvoicesExcel(
    sheet([
      ["00002681", "04/09/2026", "SHINMEI", 15768000, "Hoá đơn thay thế cho hóa đơn số 00002507", "THANHTUNG", "C.SHINMEI-VN"],
      ["00002315", "04/08/2026", "PANASONIC", 46810000, "Hóa đơn đã bị thay thế bởi hóa đơn số 00002617", "PHAMDUNG", "C.PANASONIC"],
      ["00002707", "08/09/2026", "PANASONIC", 40576464, "Hóa đơn đã bị điều chỉnh bởi hóa đơn số 00002800", "PHAMDUNG", "C.PANASONIC"],
      ["00002800", "17/09/2026", "PANASONIC", 3240, "Hoá đơn điều chỉnh cho hóa đơn số 00002707", "PHAMDUNG", "C.PANASONIC"],
      ["00002735", "10/09/2026", "VNPT", -103709808, "Hoá đơn điều chỉnh cho hóa đơn số 00002472", "MINHQUAN", "C.VNPTHANOI"],
      ["00002911", "25/09/2026", "BOSHOKU", 0, "Hoá đơn điều chỉnh cho hóa đơn số 00002110", "MINHQUAN", "C.BOSHOKU"],
      ["00002612", "27/08/2026", "INTERPLEX", 107248770, "Hoá đơn mới", "DANGTAN", "INTERPLEX-HN."],
      ["00002362", "09/08/2026", "PAVICO", 26244000, "Hoá đơn mới", "DANGTAN", "PAVICO"],
      ["00002341", "07/08/2026", "AVI", 4536000, "Hoá đơn mới", "DANGTAN", "AVI1"],
      ["00002500", "24/08/2026", "DONG SONG XANH", 5514048, "Hoá đơn mới", "DANGTAN", "DONGSONGXANH"],
      ["00002506", "24/08/2026", "HOANG LONG", 17594820, "Hoá đơn mới", "DANGTAN", "HOANGLONG."],
      ["00002631", "28/08/2026", "PB GLOBAL", 23904720, "Hoá đơn mới", "DANGTAN", "PB-GLOBAL."],
      ["00002331", "06/08/2026", "SHENYAN", 10500000, "Hoá đơn mới", "THANHTUNG", "C.SHENYANVIETNAM"],
    ])
  );

  it("hoá đơn thay thế ĐƯỢC nhập (trước đây bị bỏ nhầm) và ghi số hoá đơn cũ nó thay", () => {
    const row = r.rows.find((x) => x.invoiceNumber === "00002681")!;
    expect(row).toMatchObject({ customerCode: "SHINMEI-VN", originalAmount: 15768000, kind: "REPLACEMENT", replaces: ["00002507"] });
  });

  it("hoá đơn cũ/gốc bị thay thế hoặc điều chỉnh không nhập, đưa vào danh sách xoá", () => {
    expect(r.rows.find((x) => x.invoiceNumber === "00002315")).toBeUndefined();
    expect(r.rows.find((x) => x.invoiceNumber === "00002707")).toBeUndefined();
    expect(r.skippedReplaced).toBe(2);
    expect(r.removals).toContainEqual({ customerCode: "PANASONIC", invoiceNumber: "00002315", reason: "REPLACED", replacedBy: "00002617" });
    expect(r.removals).toContainEqual({ customerCode: "PANASONIC", invoiceNumber: "00002707", reason: "ADJUSTED", replacedBy: "00002800" });
  });

  it("hoá đơn điều chỉnh dương: nhập + xoá hoá đơn gốc; điều chỉnh 0 đồng: không nhập nhưng vẫn xoá hoá đơn gốc", () => {
    expect(r.rows.find((x) => x.invoiceNumber === "00002800")).toMatchObject({ kind: "ADJUSTMENT", replaces: ["00002707"] });
    expect(r.rows.find((x) => x.invoiceNumber === "00002735")).toBeUndefined();
    expect(r.rows.find((x) => x.invoiceNumber === "00002911")).toBeUndefined();
    expect(r.skippedNonPositiveAdjustment).toBe(2);
    expect(r.removals).toContainEqual({ customerCode: "BOSHOKU", invoiceNumber: "00002110", reason: "ADJUSTED", replacedBy: null });
    expect(r.errors).toEqual([]); // điều chỉnh 0 đồng không còn báo lỗi "sai tổng tiền"
  });

  it("điều chỉnh âm (trả hàng) ghi rõ hoá đơn gốc: trừ tiền vào hoá đơn gốc, KHÔNG xoá hoá đơn gốc", () => {
    expect(r.reductions).toEqual([{ customerCode: "VNPTHANOI", originalNumber: "00002472", adjustmentNumber: "00002735", amount: 103709808 }]);
    expect(r.removals.find((x) => x.invoiceNumber === "00002472")).toBeUndefined();
    expect(r.unresolvedReductions).toEqual([]);
  });

  it("gốc 'đã bị điều chỉnh' bởi hoá đơn âm: giữ, không vào danh sách xoá; điều chỉnh âm không ghi gốc: báo Admin chỉnh tay", () => {
    const x = parseDebtNewInvoicesExcel(
      sheet([
        ["00003200", "15/10/2026", "GLOBAL", 32637168, "Hóa đơn đã bị điều chỉnh bởi hóa đơn số 00003313", "MINHQUAN", "C.GLOBAL-VN"],
        ["00003313", "23/10/2026", "GLOBAL", -25688448, "Hoá đơn điều chỉnh cho hóa đơn số 00003200", "MINHQUAN", "C.GLOBAL-VN"],
        ["00003274", "20/10/2026", "GLOBAL", 28167210, "Hóa đơn đã bị điều chỉnh", "MINHQUAN", "C.GLOBAL-VN"],
        ["00003340", "26/10/2026", "NOVOPHARM", -242613, "Hoá đơn điều chỉnh", "THANHTUNG", "C.NOVOPHARM"],
      ])
    );
    expect(x.removals).toEqual([]);
    expect(x.reductions).toEqual([{ customerCode: "GLOBAL-VN", originalNumber: "00003200", adjustmentNumber: "00003313", amount: 25688448 }]);
    expect(x.unresolvedReductions).toEqual([{ customerCode: "NOVOPHARM", invoiceNumber: "00003340", amount: 242613, refs: [] }]);
    expect(x.rows).toEqual([]);
  });

  it("khách không thuộc phòng (Interplex, Pavico, AVI1, Đồng Song Xanh, Hoàng Long, PB Global) bị bỏ qua hoàn toàn", () => {
    for (const n of ["00002612", "00002362", "00002341", "00002500", "00002506", "00002631"]) {
      expect(r.rows.map((x) => x.invoiceNumber)).not.toContain(n);
    }
    expect(r.skippedNonPkd1).toBe(6);
    expect(r.rows.map((x) => x.invoiceNumber)).toContain("00002331"); // hoá đơn mới bình thường vẫn nhập
  });
});

describe("chống nhập trùng Tiền về theo số tiền + nội dung", () => {
  const d = (s: string) => new Date(`${s}T00:00:00+07:00`);
  const desc = "Thu tiền khách hàng CÔNG TY TNHH NAM DƯỢC theo hóa đơn 00002824";
  const key = (amount: number, date: Date | null, text = desc) => ({ amount, date, descKey: paymentDescKey(text) });

  it("cùng số tiền + nội dung, mã khách khác nhau vẫn là trùng", () => {
    expect(isFuzzyDuplicate(key(7803972, d("2026-10-08")), key(7803972, d("2026-10-08")))).toBe(true);
  });
  it("ngày lệch ít (<= 10 ngày) vẫn trùng; lệch nhiều (tháng khác) là giao dịch khác", () => {
    expect(isFuzzyDuplicate(key(100, d("2026-10-08")), key(100, d("2026-10-12")))).toBe(true);
    expect(isFuzzyDuplicate(key(100, d("2026-10-08")), key(100, d("2026-11-20")), new Date("2026-12-01"))).toBe(false);
  });
  it("ngày vô lý (năm 2027+ do đọc sai) hoặc thiếu ngày -> coi là trùng nếu nội dung giống hệt", () => {
    expect(isFuzzyDuplicate(key(100, d("2027-05-08")), key(100, d("2026-09-16")), new Date("2026-10-16"))).toBe(true);
    expect(isFuzzyDuplicate(key(100, null), key(100, d("2026-09-16")))).toBe(true);
  });
  it("cùng khách + cùng số tiền + cùng ngày thì trùng dù nội dung khác (kế toán vs sao kê ngân hàng: Quang Xanh 11/2026)", () => {
    const tx = (amount: number, date: Date | null, customerCode: string | null) => ({ amount, date, customerCode });
    const old = tx(23124744, d("2026-11-02"), "MP-QUANGXANH");
    expect(isSameCustomerTransaction(tx(23124744, d("2026-11-02"), "MP-QUANGXANH"), old)).toBe(true);
    expect(isSameCustomerTransaction(tx(23124744, d("2026-11-03"), "MP-QUANGXANH"), old)).toBe(true); // lệch 1 ngày vẫn trùng
    expect(isSameCustomerTransaction(tx(23124744, d("2026-11-05"), "MP-QUANGXANH"), old)).toBe(false); // lệch nhiều ngày: giao dịch khác
    expect(isSameCustomerTransaction(tx(23124744, d("2026-11-02"), "KHAC"), old)).toBe(false); // khác khách
    expect(isSameCustomerTransaction(tx(23124745, d("2026-11-02"), "MP-QUANGXANH"), old)).toBe(false); // khác số tiền
    expect(isSameCustomerTransaction(tx(23124744, d("2026-11-02"), null), old)).toBe(false); // không có mã khách
    expect(isSameCustomerTransaction(tx(23124744, null, "MP-QUANGXANH"), old)).toBe(false); // thiếu ngày
  });
  it("khác số tiền hoặc nội dung ngắn/chung chung -> không coi là trùng", () => {
    expect(isFuzzyDuplicate(key(100, d("2026-10-08")), key(101, d("2026-10-08")))).toBe(false);
    expect(isFuzzyDuplicate(key(100, d("2026-10-08"), "chuyen tien"), key(100, d("2026-10-08"), "chuyen tien"))).toBe(false);
  });
});
