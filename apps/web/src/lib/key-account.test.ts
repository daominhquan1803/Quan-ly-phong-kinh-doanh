import { describe, it, expect } from "vitest";
import { actionPatchSchema, canEditKey, changeDue, contactSchema, goalSchema, issuePatchSchema, missingRoles, ymdToDate } from "./key-account";

const s = (role: string, accessLevel = "FULL", id = "u1") => ({ user: { id, role, accessLevel } });

describe("quyền sửa hồ sơ", () => {
  it("NVKD phụ trách được, NVKD khác không", () => {
    expect(canEditKey(s("SALES"), "u1")).toBe(true);
    expect(canEditKey(s("SALES"), "u2")).toBe(false);
    expect(canEditKey(s("SALES"), null)).toBe(false);
  });
  it("ADMIN FULL/OPERATOR được, VIEWER không", () => {
    expect(canEditKey(s("ADMIN"), "u2")).toBe(true);
    expect(canEditKey(s("ADMIN", "OPERATOR"), "u2")).toBe(true);
    expect(canEditKey(s("ADMIN", "VIEWER"), "u2")).toBe(false);
  });
});

describe("quy tắc", () => {
  it("ngày là 0h giờ VN", () => {
    expect(ymdToDate("2026-12-04").toISOString()).toBe("2026-12-03T17:00:00.000Z");
  });
  it("thiếu vai trò: bỏ qua người đã nghỉ, một người giữ nhiều vai", () => {
    expect(missingRoles([{ roles: ["DECIDER", "BUYER"], active: true }, { roles: ["QC"], active: false }])).toEqual(["WAREHOUSE", "QC"]);
  });
  it("đổi hạn giữ lại hạn cũ", () => {
    const r = changeDue({ dueDate: ymdToDate("2026-12-10"), dueHistory: [] }, ymdToDate("2026-12-20"), "khách hoãn", "u1", new Date("2026-12-09T00:00:00Z"));
    expect(r.dueDate).toEqual(ymdToDate("2026-12-20"));
    expect(r.dueHistory).toEqual([{ from: "2026-12-09T17:00:00.000Z", to: "2026-12-19T17:00:00.000Z", reason: "khách hoãn", byId: "u1", at: "2026-12-09T00:00:00.000Z" }]);
  });
  it("đóng hành động phải có kết quả, đổi hạn phải có lý do", () => {
    expect(actionPatchSchema.safeParse({ close: true }).success).toBe(false);
    expect(actionPatchSchema.safeParse({ close: true, result: "đã gửi mẫu" }).success).toBe(true);
    expect(actionPatchSchema.safeParse({ dueDate: "2026-12-20" }).success).toBe(false);
  });
  it("đóng vấn đề phải ghi cách xử lý", () => {
    expect(issuePatchSchema.safeParse({ close: true }).success).toBe(false);
  });
  it("người liên hệ cần ít nhất 1 vai trò; mục tiêu cần căn cứ", () => {
    expect(contactSchema.safeParse({ name: "A", roles: [] }).success).toBe(false);
    expect(goalSchema.safeParse({ year: 2027, quarter: 1, type: "REVENUE", target: 100, deadline: "2027-03-31", basis: "" }).success).toBe(false);
  });
});
