import { describe, expect, it } from "vitest";
import { toVndPrice } from "../../../../packages/db/src/po-tracking-from-orders";
import { formatUnitPrice } from "./utils";

describe("đơn giá ngoại tệ", () => {
  it("quy đổi đúng đơn Leotech D12.26MQ54A", () => {
    expect(toVndPrice(0.0169, 25000)).toBe(422.5);
    expect(5200 * toVndPrice(0.0169, 25000)).toBe(2_197_000);
    expect(toVndPrice(140, 1)).toBe(140);
  });
  it("hiện đúng loại tiền", () => {
    expect(formatUnitPrice(0.0169, "USD")).toBe("0,0169 USD");
    expect(formatUnitPrice("0.0169")).toContain("0,0169");
  });
});
