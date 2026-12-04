import { describe, it, expect } from "vitest";
import { buildMatcher, goalProgress, groupItems, lastMonths, purchaseAccountKey, vnMonth, type Line } from "./purchase-items";

const d = (s: string) => new Date(`${s}T10:00:00+07:00`);
const L = (date: string, code: string | null, name: string, qty = 10, unit = "cái", value = 100): Line =>
  ({ amisOrderId: Number(date.replace(/-/g, "")), orderDate: d(date), itemCode: code, itemName: name, unit, quantity: qty, value });

describe("khớp khách", () => {
  const m = buildMatcher(
    [{ id: "a", codes: ["SAMJU"], names: ["Công ty Samju Vina"] }, { id: "b", codes: ["BIG"], names: ["Bigfun"] }],
    [{ accountKey: purchaseAccountKey({ accountName: "SJ chi nhánh 2", accountCode: null }), customerId: "a" }],
  );
  it("gán tay > mã > tên", () => {
    expect(m({ accountName: "SJ chi nhánh 2", accountCode: null })).toBe("a");
    expect(m({ accountName: "tên lạ", accountCode: "BIG" })).toBe("b");
    expect(m({ accountName: "CÔNG TY SAMJU VINA", accountCode: null })).toBe("a");
  });
  it("mã của khách khác thắng tên", () => {
    expect(m({ accountName: "Công ty Samju Vina", accountCode: "BIG" })).toBe("b");
  });
});

describe("gộp mã hàng", () => {
  it("một tên nhiều mã thành 1 mặt hàng, vẫn xem được từng mã", () => {
    const [g, ...rest] = groupItems([L("2026-01-05", "TC01", "Thùng carton A"), L("2026-06-05", "TC01-N", "thùng  carton a")]);
    expect(rest).toHaveLength(0);
    expect(g.codes.map((c) => c.code).sort()).toEqual(["TC01", "TC01-N"]);
    expect(g.monthly).toEqual({ "2026-01": 10, "2026-06": 10 });
  });
  it("một mã đổi tên: nối bắc cầu, lấy tên mới nhất", () => {
    const g = groupItems([L("2026-01-05", "X", "Túi cũ"), L("2026-02-05", "X", "Túi mới"), L("2026-03-05", "Y", "Túi mới")]);
    expect(g).toHaveLength(1);
    expect(g[0].name).toBe("Túi mới");
  });
  it("khác đơn vị thì tách", () => {
    expect(groupItems([L("2026-01-05", "X", "Màng", 1, "kg"), L("2026-01-06", "X", "Màng", 1, "cuộn")])).toHaveLength(2);
  });
  it("tên giả (Không rõ tên hàng) không dùng để nối", () => {
    expect(groupItems([L("2026-01-05", "X", "(Không rõ tên hàng)"), L("2026-01-06", "Y", "(Không rõ tên hàng)")])).toHaveLength(2);
  });
});

describe("tháng và mục tiêu", () => {
  it("ranh giới tháng theo giờ VN", () => {
    expect(vnMonth(new Date("2026-11-30T17:30:00Z"))).toBe("2026-12");
    expect(lastMonths(d("2026-02-10"), 3)).toEqual(["2025-12", "2026-01", "2026-02"]);
  });
  const base = { year: 2027, quarter: 1, deadline: d("2027-03-31") };
  it("giá trị: trong quý, kèm cùng kỳ", () => {
    const r = goalProgress({ ...base, type: "REVENUE", target: 150 }, [L("2026-02-01", "X", "A", 1, "cái", 70), L("2027-02-01", "X", "A", 1, "cái", 200), L("2027-04-01", "X", "A")]);
    expect(r).toEqual({ actual: 200, lastYear: 70, achieved: true });
  });
  it("mặt hàng mới: đổi mã cùng tên KHÔNG tính là mới", () => {
    const r = goalProgress({ ...base, type: "NEW_ITEM", target: 1 }, [L("2026-06-01", "X", "A"), L("2027-02-01", "X2", "A"), L("2027-02-02", "Z", "B")]);
    expect(r.actual).toBe(1);
  });
  it("PO đầu: đạt khi đơn đầu tiên nằm trong quý và trước hạn", () => {
    expect(goalProgress({ ...base, type: "FIRST_PO", target: 1 }, [L("2027-03-31", "X", "A")]).achieved).toBe(true);
    expect(goalProgress({ ...base, type: "FIRST_PO", target: 1 }, [L("2026-03-01", "X", "A")]).achieved).toBe(false);
  });
  it("tỉ trọng: app không tính", () => {
    expect(goalProgress({ ...base, type: "SHARE", target: 30 }, []).achieved).toBeNull();
  });
});
