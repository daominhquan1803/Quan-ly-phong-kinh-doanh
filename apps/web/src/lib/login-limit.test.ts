import { describe, it, expect } from "vitest";
import { takeLoginAttempt as take, clearLoginAttempts } from "./login-limit";

const fail = (n: number, email: string, ip: string, now = 0) => Array.from({ length: n }, () => take(email, ip, now));

describe("giới hạn đăng nhập sai", () => {
  it("lần thứ 6 bị chặn, không phân biệt hoa thường, hết 15 phút thì mở", () => {
    expect(fail(5, "a@x", "1")).not.toContain(false);
    expect(take("A@X", "1", 1)).toBe(false);
    expect(take("a@x", "1", 15 * 60_000)).toBe(true);
  });

  it("một máy đoán mãi không khoá người dùng ở máy khác", () => {
    fail(100, "b@x", "1");
    expect(take("b@x", "2", 0)).toBe(true);
  });

  it("đổi địa chỉ liên tục vẫn bị chặn sau 30 lần", () => {
    for (let i = 0; i < 30; i++) take("c@x", `ip${i}`, 0);
    expect(take("c@x", "moi", 0)).toBe(false);
  });

  it("đăng nhập đúng thì xoá bộ đếm", () => {
    fail(5, "d@x", "1");
    clearLoginAttempts("d@x", "1");
    expect(take("d@x", "1", 0)).toBe(true);
  });
});
