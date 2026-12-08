import { describe, expect, it } from "vitest";
import { cohortStats, dueFrom, enoughAttempts, matchFirstOrder, nameKeyOf, ratioText, viewOf, type OrderLite } from "./new-customer";

const d = (s: string) => new Date(`${s}T00:00:00+07:00`);
const order = (over: Partial<OrderLite>): OrderLite => ({ id: "1", orderCode: "DH1", customerName: "Công ty TNHH Samju Vina", orderDate: d("2026-11-10"), totalValue: 100, status: "NEW", ...over });
const lead = { nameKey: nameKeyOf("Samju Vina"), contactedAt: d("2026-11-01"), orderId: null };

describe("matchFirstOrder", () => {
  it("lấy đơn thật sớm nhất, bỏ đơn mẫu, đơn huỷ, đơn trước ngày liên hệ", () => {
    const hit = matchFirstOrder(lead, [
      order({ id: "old", orderDate: d("2026-10-01") }),
      order({ id: "sample", orderDate: d("2026-11-02"), totalValue: 0 }),
      order({ id: "cancel", orderDate: d("2026-11-03"), status: "CANCELLED" }),
      order({ id: "late", orderDate: d("2026-11-20") }),
      order({ id: "first", orderDate: d("2026-11-10") }),
    ]);
    expect(hit?.id).toBe("first");
  });
  it("tên ngắn phải trùng hẳn", () => {
    expect(matchFirstOrder({ ...lead, nameKey: "lg" }, [order({ customerName: "LG Display" })])).toBeNull();
  });
  it("đơn gắn tay được ưu tiên", () => {
    expect(matchFirstOrder({ ...lead, orderId: "x" }, [order({ id: "x", customerName: "Tên khác" })])?.id).toBe("x");
  });
});

describe("viewOf và cohortStats", () => {
  const c = { stage: "CARING", contactedAt: d("2026-09-01"), dueAt: dueFrom(d("2026-09-01")) };
  it("quá hạn khi còn mở", () => {
    expect(viewOf(c, null, d("2026-12-01")).overdue).toBe(true);
    expect(viewOf({ ...c, stage: "LOST" }, null, d("2026-12-01")).overdue).toBe(false);
  });
  it("có đơn sau 60 ngày là chuyển đổi muộn", () => {
    expect(viewOf(c, order({ orderDate: d("2026-11-15") }), d("2026-12-01"))).toMatchObject({ status: "WON", late: true, overdue: false });
  });
  it("đơn muộn không tính vào won, lứa chưa đủ 60 ngày là tạm tính", () => {
    const s = cohortStats(
      [
        { contactedAt: d("2026-11-01"), status: "WON", late: false },
        { contactedAt: d("2026-11-01"), status: "WON", late: true },
        { contactedAt: d("2026-11-01"), status: "LOST", late: false },
        { contactedAt: d("2026-11-01"), status: "CARING", late: false },
      ],
      d("2026-12-01")
    );
    expect(s).toEqual({ total: 4, won: 1, lateWon: 1, lost: 1, open: 1, provisional: true });
  });
});

describe("ratioText và enoughAttempts", () => {
  it("mẫu nhỏ chỉ hiện số", () => {
    expect(ratioText(1, 3)).toBe("1/3");
    expect(ratioText(3, 20)).toBe("15% (3/20)");
  });
  it("cần 3 lần cách nhau 5 ngày", () => {
    expect(enoughAttempts([d("2026-11-01"), d("2026-11-02"), d("2026-11-07")])).toBe(false);
    expect(enoughAttempts([d("2026-11-01"), d("2026-11-06"), d("2026-11-11")])).toBe(true);
  });
});

describe("so tên công ty", () => {
  const order = (customerName: string) => [{ id: "o", orderCode: "DH", customerName, orderDate: new Date("2026-11-05"), totalValue: 10, status: "NEW" }];
  const match = (name: string, orderName: string) => matchFirstOrder({ nameKey: nameKeyOf(name), contactedAt: new Date("2026-11-01"), orderId: null }, order(orderName));

  it("khớp dù viết Cty, thiếu loại hình, có dấu câu", () => {
    expect(match("Cty TNHH Legend Bright (Việt Nam)", "CÔNG TY TNHH LEGEND BRIGHT VIỆT NAM")).not.toBeNull();
    expect(match("CÔNG TY TNHH CƠ ĐIỆN LIYANG VIỆT NAM.", "Công ty TNHH Cơ điện Liyang")).not.toBeNull();
  });
  it("không khớp công ty khác chỉ vì chung một phần tên", () => {
    expect(match("Công ty TNHH Samsung Việt Nam", "Công ty TNHH Samsung Display Việt Nam")).toBeNull();
  });
});
