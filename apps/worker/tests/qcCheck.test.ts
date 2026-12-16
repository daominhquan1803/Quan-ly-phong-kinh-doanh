import { describe, it, expect } from "vitest";
import { gradeItem, conclude, buildQcMessage, resultsHash, splitText, type QcItem } from "../../../packages/db/src/qc-check";

const ok: QcItem = {
  code: "SI00001.1", found: true, status: "ACTIVE", category: "Túi", name: "Túi PE 20x30", description: "Túi PE",
  specRows: [{ criterion: "Kích thước", value: "20x30", unit: "cm" }], hasChecklist: true, hasPackaging: true,
  versionRequested: 1, versionCurrent: 1,
};

describe("gradeItem", () => {
  it("đạt khi đủ 4 tiêu chí", () => expect(gradeItem("SI00001.1", ok)).toMatchObject({ verdict: "DAT", missing: [], warnings: [] }));
  it("thiếu nêu tên trường", () => {
    const r = gradeItem("X", { ...ok, status: "PENDING_QC", hasChecklist: false, hasPackaging: false, description: " ", category: null, specRows: [] });
    expect(r.verdict).toBe("THIEU");
    expect(r.missing).toEqual(["Trạng thái (chưa Đang hoạt động)", "Loại sản phẩm", "Mô tả", "Thông số kích thước", "Các mục cần QC", "Hướng dẫn đóng gói"]);
  });
  it("hạt chống ẩm chỉ cần định lượng", () => {
    const bead = { ...ok, name: "Hạt chống ẩm 5g", specRows: [{ criterion: "Định lượng", value: "5", unit: "g" }] };
    expect(gradeItem("H", bead).verdict).toBe("DAT");
    expect(gradeItem("H", { ...bead, specRows: [] }).missing).toEqual(["Định lượng"]);
  });
  it("không tìm thấy / lỗi QC", () => {
    expect(gradeItem("X", { code: "X", found: false }).verdict).toBe("KHONG_TIM_THAY");
    expect(gradeItem("X", null).verdict).toBe("CHUA_XAC_DINH");
  });
  it("cảnh báo lệch chất liệu, kích thước, phiên bản — không làm trượt", () => {
    const r = gradeItem("X", { ...ok, name: "Túi PE 20x30", description: "Túi PVC", specRows: [{ criterion: "Kích thước", value: "25x30", unit: "cm" }], versionRequested: 1, versionCurrent: 2 });
    expect(r.verdict).toBe("DAT");
    expect(r.warnings).toHaveLength(3);
  });
});

describe("kết luận, hash, tin", () => {
  const dat = gradeItem("A", ok), thieu = gradeItem("B", { ...ok, hasPackaging: false }), khong = gradeItem("C", null);
  it("conclude", () => {
    expect(conclude([dat])).toBe("ĐỦ THÔNG TIN");
    expect(conclude([dat, thieu, khong])).toBe("CHƯA ĐỦ");
    expect(conclude([dat, khong])).toBe("CHƯA THỂ KẾT LUẬN");
  });
  it("hash không phụ thuộc thứ tự, đổi khi kết quả đổi", () => {
    expect(resultsHash([dat, thieu])).toBe(resultsHash([thieu, dat]));
    expect(resultsHash([dat])).not.toBe(resultsHash([thieu]));
  });
  it("tin đúng mẫu, không có giá", () => {
    const t = buildQcMessage({ orderNo: "DH1", customer: "Khách A" }, [dat, thieu]);
    expect(t).toContain("Kết luận: CHƯA ĐỦ");
    expect(t).toContain("- B: Thiếu: Hướng dẫn đóng gói");
    expect(t).toContain("Tổng số mã: 2 | Đạt: 1 | Chưa đạt/chưa xác định: 1");
  });
  it("splitText giữ mỗi phần dưới giới hạn", () => {
    const parts = splitText(Array.from({ length: 100 }, (_, i) => `dòng ${i} ${"x".repeat(50)}`).join("\n"), 500);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 500)).toBe(true);
  });
});
