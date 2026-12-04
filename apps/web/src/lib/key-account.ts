import { z } from "zod";
import { ISSUE_TYPES } from "./customer-care";

export const KEY_REASONS = ["REVENUE", "POTENTIAL", "STRATEGIC"] as const;
export const REASON_LABEL = { REVENUE: "Doanh số", POTENTIAL: "Tiềm năng", STRATEGIC: "Chiến lược" } as const;
export const CONTACT_ROLES = ["DECIDER", "BUYER", "WAREHOUSE", "QC", "OTHER"] as const;
export type ContactRole = (typeof CONTACT_ROLES)[number];
export const ROLE_LABEL: Record<ContactRole, string> = { DECIDER: "Quyết định", BUYER: "Mua hàng", WAREHOUSE: "Kho", QC: "QC", OTHER: "Khác" };
export const REQUIRED_ROLES: ContactRole[] = ["DECIDER", "BUYER", "WAREHOUSE", "QC"];
export const GOAL_TYPES = ["REVENUE", "FIRST_PO", "NEW_ITEM", "SHARE"] as const;
export type GoalType = (typeof GOAL_TYPES)[number];
export const GOAL_TYPE_LABEL: Record<GoalType, string> = { REVENUE: "Giá trị đặt (gồm VAT)", FIRST_PO: "Có PO đầu tiên", NEW_ITEM: "Mặt hàng mới", SHARE: "Tỉ trọng mua (%)" };
export const GOAL_STATUS_LABEL = { PROPOSED: "Chờ duyệt", APPROVED: "Đã duyệt", REJECTED: "Không duyệt" } as const;
export const NOTE_TYPE_LABEL = { NEED_BOSS: "Cần sếp tham gia", DIRECTIVE: "Chỉ đạo", ATTENTION: "Lưu ý quan trọng" } as const;
export const MEET_CYCLE_DEFAULT = 30;
export const ISSUE_DUE_DAYS = 7;

export const defaultContactCycle = (selling: boolean) => (selling ? 7 : 14);
export const ymdToDate = (ymd: string) => new Date(`${ymd}T00:00:00+07:00`);

type S = { user: { id: string; role: string; accessLevel?: string } };
export function canEditKey(session: S, salesEmployeeId: string | null): boolean {
  const { id, role, accessLevel } = session.user;
  if (role === "ADMIN") return (accessLevel ?? "FULL") !== "VIEWER";
  return salesEmployeeId === id;
}

export function missingRoles(contacts: { roles: string[]; active: boolean }[]): ContactRole[] {
  const have = new Set(contacts.filter((c) => c.active).flatMap((c) => c.roles));
  return REQUIRED_ROLES.filter((r) => !have.has(r));
}

export type DueChange = { from: string; to: string; reason: string; byId: string; at: string };
export function changeDue(a: { dueDate: Date; dueHistory: DueChange[] }, to: Date, reason: string, byId: string, now: Date) {
  return { dueDate: to, dueHistory: [...a.dueHistory, { from: a.dueDate.toISOString(), to: to.toISOString(), reason, byId, at: now.toISOString() }] };
}

const text = (msg: string, max = 1000) => z.string().trim().min(1, msg).max(max);
const opt = (max = 200) => z.string().trim().max(max).optional().nullable();
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày không hợp lệ");

export const keyAccountSchema = z.object({
  customerId: text("Chưa chọn khách hàng", 50),
  reason: z.enum(KEY_REASONS),
  contactCycleDays: z.number().int().min(1).max(90).nullable().optional(),
  meetCycleDays: z.number().int().min(7).max(180).optional(),
});
export const contactSchema = z.object({
  name: text("Nhập họ tên", 100),
  roles: z.array(z.enum(CONTACT_ROLES)).min(1, "Chọn ít nhất 1 vai trò"),
  phone: opt(50),
  email: opt(100),
  relationNote: opt(500),
  active: z.boolean().optional(),
});
export const goalSchema = z.object({
  year: z.number().int().min(2026).max(2100),
  quarter: z.number().int().min(1).max(4),
  type: z.enum(GOAL_TYPES),
  target: z.number().positive("Chỉ tiêu phải lớn hơn 0"),
  deadline: ymd,
  basis: text("Ghi căn cứ đặt mục tiêu"),
});
export const actionSchema = z.object({
  content: text("Nhập nội dung việc"),
  assigneeId: text("Chọn người làm", 50),
  dueDate: ymd,
  goalId: z.string().min(1).optional().nullable(),
});
export const actionPatchSchema = z
  .object({ close: z.boolean().optional(), result: opt(1000), dueDate: ymd.optional(), reason: opt(500) })
  .superRefine((v, ctx) => {
    if (v.close && !v.result) ctx.addIssue({ code: "custom", path: ["result"], message: "Đóng việc phải ghi kết quả" });
    if (v.dueDate && !v.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: "Đổi hạn phải ghi lý do" });
    if (!v.close && !v.dueDate) ctx.addIssue({ code: "custom", message: "Không có gì để cập nhật" });
  });
export const issueSchema = z.object({
  type: z.enum(ISSUE_TYPES),
  description: text("Mô tả vấn đề"),
  ownerId: text("Chọn người theo dõi", 50),
  dueDate: ymd.optional(),
});
export const issuePatchSchema = z
  .object({ update: opt(1000), close: z.boolean().optional(), resolution: opt(1000) })
  .superRefine((v, ctx) => {
    if (v.close && !v.resolution) ctx.addIssue({ code: "custom", path: ["resolution"], message: "Đóng vấn đề phải ghi cách xử lý" });
    if (!v.close && !v.update) ctx.addIssue({ code: "custom", path: ["update"], message: "Nhập diễn biến" });
  });
export const noteSchema = z.object({ type: z.enum(["NEED_BOSS", "DIRECTIVE", "ATTENTION"]), content: text("Nhập nội dung") });
export const aliasSchema = z.object({ accountName: text("Thiếu tên", 300), accountCode: opt(50) });

export type Light = "RED" | "YELLOW" | "GREEN";
export const SOON_DAYS = 2;
const DAY = 86_400_000;
const VN = 7 * 3600_000;
const vnDayStart = (t: number) => Math.floor((t + VN) / DAY) * DAY - VN;

/** Số ngày quá hạn liên hệ/gặp (âm = còn lại). Chu kỳ tính từ ngày đưa vào nhóm nếu chưa liên hệ sau đó. */
export function cycleOverdue(addedAt: Date, last: Date | null, cycle: number, now: Date) {
  const from = Math.max(addedAt.getTime(), last?.getTime() ?? 0);
  return Math.round((vnDayStart(now.getTime()) - vnDayStart(from)) / DAY) - cycle;
}

export function keyAlerts(i: { contactOverdue: number; meetOverdue: number; openActions: number; overdueActions: number; openIssues: number; overdueIssues: number; overdueDebt: number }) {
  const red: string[] = [];
  const yellow: string[] = [];
  if (i.contactOverdue > 0) red.push(`Quá hạn liên hệ ${i.contactOverdue} ngày`);
  else if (i.contactOverdue >= -SOON_DAYS) yellow.push(i.contactOverdue === 0 ? "Đến hạn liên hệ hôm nay" : `Còn ${-i.contactOverdue} ngày đến hạn liên hệ`);
  if (i.meetOverdue > 0) red.push(`Quá hạn gặp ${i.meetOverdue} ngày`);
  if (i.overdueActions > 0) red.push(`${i.overdueActions} việc quá hạn`);
  if (i.overdueIssues > 0) red.push(`${i.overdueIssues} vấn đề quá hạn`);
  if (i.overdueDebt > 0) red.push(`Nợ quá hạn ${Math.round(i.overdueDebt).toLocaleString("vi-VN")} ₫`);
  if (i.openActions === 0) yellow.push("Không có việc đang mở");
  if (i.openIssues > i.overdueIssues) yellow.push(`${i.openIssues - i.overdueIssues} vấn đề đang mở`);
  const light: Light = red.length ? "RED" : yellow.length ? "YELLOW" : "GREEN";
  return { light, red, yellow };
}
