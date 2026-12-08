import { describe, expect, it } from "vitest";
import { realOrderWhere } from "./week-plan";

describe("realOrderWhere", () => {
  it("bỏ đơn mẫu (giá trị 0) từ tuần 07/12/2026", () => {
    expect(realOrderWhere(new Date("2026-12-07T00:00:00+07:00"))).toEqual({ totalValue: { gt: 0 } });
  });
  it("giữ cách tính cũ cho tuần trước đó", () => {
    expect(realOrderWhere(new Date("2026-11-30T00:00:00+07:00"))).toEqual({});
  });
});
