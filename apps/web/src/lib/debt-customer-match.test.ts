import { describe, expect, it } from "vitest";
import { debtCustomerCode } from "./debt-customer-match";

describe("debtCustomerCode", () => {
  it("gộp mã NAMSONPHUTHO về NAMSONPT", () => {
    expect(debtCustomerCode("NAMSONPHUTHO")).toBe("NAMSONPT");
    expect(debtCustomerCode("C.NamSonPT")).toBe("NAMSONPT");
  });
});
