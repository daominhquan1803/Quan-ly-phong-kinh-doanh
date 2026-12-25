import { describe, expect, it } from "vitest";
import { planDedupe, taxKey, type DedupeRow } from "./prospect-dedupe";

const r = (id: string, tax: string | null, who: string, o: Partial<DedupeRow> = {}): DedupeRow => ({
  id, sourceKey: id, companyName: o.companyName ?? `Cty ${tax ?? id}`, taxCode: tax, assigneeId: who, assigneeName: who, track: "ACTIVE",
  milestone: 0, steps: 0, lastStepDate: null, receivedAt: "2026-12-25", protectedRow: false, ...o,
});

describe("taxKey", () => {
  it("bỏ số 0 đầu và ký tự lạ", () => {
    expect(taxKey("0103831408")).toBe("103831408");
    expect(taxKey("103831408")).toBe("103831408");
    expect(taxKey("0102 - 3456")).toBeNull(); // quá ngắn
  });
});

describe("planDedupe", () => {
  it("mốc cao hơn giữ", () => {
    const p = planDedupe([r("a", "0101234567", "dung", { milestone: 2 }), r("b", "101234567", "tung", { milestone: 1 })], "tung");
    expect(p.groups[0].keep.id).toBe("a");
    expect(p.groups[0].remove.map((x) => x.id)).toEqual(["b"]);
  });
  it("ngang nhau thì Tùng giữ", () => {
    const p = planDedupe([r("a", "0101234567", "dung", { milestone: 1 }), r("b", "0101234567", "tung", { milestone: 1 })], "tung");
    expect(p.groups[0].keep.id).toBe("b");
  });
  it("ngang nhau không có Tùng thì để nguyên và liệt kê", () => {
    const p = planDedupe([r("a", "0101234567", "dung"), r("b", "0101234567", "tan")], "tung");
    expect(p.groups).toEqual([]);
    expect(p.uncertain.length).toBe(1);
  });
  it("cùng người: giữ dòng nhiều lịch sử", () => {
    const p = planDedupe([r("a", "0101234567", "dung", { steps: 1 }), r("b", "0101234567", "dung", { steps: 3 })], "tung");
    expect(p.groups[0].keep.id).toBe("b");
  });
  it("trùng tên khác MST thì không gộp", () => {
    const p = planDedupe([r("a", "2301170724", "dung", { companyName: "Sơn Hà Bắc Ninh" }), r("b", "2300933508", "tung", { companyName: "Sơn Hà Bắc Ninh" })], "tung");
    expect(p.groups).toEqual([]);
  });
  it("không MST: gộp theo tên chuẩn hoá", () => {
    const p = planDedupe([r("a", null, "dung", { companyName: "Công ty TNHH Abc" }), r("b", null, "tung", { companyName: "ABC" })], "tung");
    expect(p.groups[0].keep.id).toBe("b");
  });
  it("không MST nhưng cùng tên với khách có MST thì liệt kê, không gộp", () => {
    const p = planDedupe([r("a", "0101234567", "dung", { companyName: "Mutek" }), r("b", null, "tung", { companyName: "Cty Mutek" })], "tung");
    expect(p.groups).toEqual([]);
    expect(p.uncertain.length).toBe(1);
  });
  it("dòng xoá đã thành khách hàng thì hỏi, không xoá", () => {
    const p = planDedupe([r("a", "0101234567", "dung", { milestone: 2 }), r("b", "0101234567", "tung", { protectedRow: true })], "tung");
    expect(p.groups).toEqual([]);
    expect(p.uncertain[0].reason).toMatch(/khách hàng/);
  });
  it("dòng DUPLICATE không bao giờ được giữ", () => {
    const p = planDedupe([r("a", "0101234567", "dung", { track: "DUPLICATE", milestone: 3 }), r("b", "0101234567", "tung")], "tung");
    expect(p.groups[0].keep.id).toBe("b");
    expect(p.groups[0].remove.map((x) => x.id)).toEqual(["a"]);
  });
});
