import { describe, expect, it } from "vitest";
import { toMs } from "../src/sync/baoGiaApp";

describe("toMs", () => {
  it("đọc được số, chuỗi số, chuỗi SQLite và ISO", () => {
    const ms = Date.UTC(2026, 11, 14, 2, 0, 0);
    expect(toMs(ms)).toBe(ms);
    expect(toMs(String(ms))).toBe(ms);
    expect(toMs("2026-12-14 02:00:00")).toBe(ms);
    expect(toMs("2026-12-14T02:00:00.000+00:00")).toBe(ms);
    expect(Number.isNaN(toMs(null))).toBe(true);
    expect(Number.isNaN(toMs("abc"))).toBe(true);
  });
});
