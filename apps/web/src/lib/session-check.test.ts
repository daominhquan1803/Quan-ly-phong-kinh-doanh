import { describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@hoanggia/db", () => ({ prisma: { user: { findUnique: h.findUnique } } }));

import { isSessionCurrent, userStamp } from "./session-check";

const user = { active: true, role: "SALES", accessLevel: "FULL", passwordHash: "$2a$10$abcdefghijklmnopqrstuv" };
const token = { id: "u1", stamp: userStamp(user) };

describe("isSessionCurrent", () => {
  it.each([
    ["không đổi gì", user, true],
    ["bị khoá", { ...user, active: false }, false],
    ["đã xoá", null, false],
    ["đổi vai trò", { ...user, role: "ADMIN" }, false],
    ["đổi mức quyền", { ...user, accessLevel: "VIEWER" }, false],
    ["đổi mật khẩu", { ...user, passwordHash: "$2a$10$zzzzzzzzzzzzzzzzzzzzzz" }, false],
  ])("%s", async (_n, row, ok) => {
    h.findUnique.mockResolvedValue(row);
    expect(await isSessionCurrent(token)).toBe(ok);
  });

  it("phiên cũ chưa có dấu -> bắt đăng nhập lại", async () => {
    h.findUnique.mockResolvedValue(user);
    expect(await isSessionCurrent({ id: "u1" })).toBe(false);
  });
});
