import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  requireSession: vi.fn(),
  isSystemAdmin: vi.fn(),
  canViewAllTasks: vi.fn(),
  findTask: vi.fn(),
  updateTasks: vi.fn(),
  createEvent: vi.fn(),
  updateReport: vi.fn(),
  notifyTask: vi.fn(),
}));

vi.mock("@/lib/rbac", () => ({
  requireSession: h.requireSession,
  isSystemAdmin: h.isSystemAdmin,
  canViewAllTasks: h.canViewAllTasks,
  ForbiddenError: class extends Error {},
  UnauthorizedError: class extends Error {},
}));

vi.mock("@hoanggia/db", () => ({
  Prisma: {},
  prisma: {
    task: { findUnique: h.findTask },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        task: { updateMany: h.updateTasks },
        taskEvent: { create: h.createEvent },
        taskReport: { update: h.updateReport },
      }),
  },
}));

vi.mock("@/lib/tasks-server", async () => {
  const actual = await vi.importActual<typeof import("@/lib/tasks-server")>("@/lib/tasks-server");
  return { ...actual, notifyTask: h.notifyTask };
});

import { GET, PATCH } from "./route";

const patch = (body: unknown) =>
  PATCH(
    new NextRequest("http://test/api/tasks/t1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: { id: "t1" } }
  );

const submittedTaskWithUnknownPhoto = () => ({
  id: "t1",
  title: "Rà hồ sơ Fortune Host",
  type: "CARE",
  status: "SUBMITTED",
  assigneeId: "u2",
  dueAt: new Date("2026-12-20T10:00:00Z"),
  reports: [
    {
      id: "r1",
      approved: null,
      files: [{ id: "f1", fileName: "zalo.jpg", mimeType: "image/jpeg", takenDate: null, dateFlag: "UNKNOWN" }],
    },
  ],
  events: [],
});

describe("PATCH /api/tasks/[id] — duyệt báo cáo có ảnh không rõ ngày chụp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.requireSession.mockResolvedValue({ user: { id: "mgr1", name: "Đào Minh Quân" } });
    h.isSystemAdmin.mockReturnValue(true);
    h.canViewAllTasks.mockReturnValue(true);
    h.findTask.mockResolvedValue(submittedTaskWithUnknownPhoto());
    h.updateTasks.mockResolvedValue({ count: 1 });
    h.createEvent.mockResolvedValue({});
    h.updateReport.mockResolvedValue({});
    h.notifyTask.mockResolvedValue(undefined);
  });

  it("trưởng phòng vẫn duyệt Đạt được khi báo cáo có ảnh dateFlag=UNKNOWN", async () => {
    const res = await patch({ action: "approve" });
    expect(res.status).toBe(200);
    expect(h.updateTasks).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "APPROVED" }) })
    );
    expect(h.updateReport).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "r1" }, data: expect.objectContaining({ approved: true }) })
    );
  });

  it("trả lại bắt buộc trưởng phòng tự nhập lý do", async () => {
    const res = await patch({ action: "return", note: "   " });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Phải ghi lý do" });
    expect(h.updateTasks).not.toHaveBeenCalled();
  });

  it("trả lại lưu đúng lý do trưởng phòng tự đánh", async () => {
    const res = await patch({ action: "return", note: "Chưa có xác nhận lần mua cuối" });
    expect(res.status).toBe(200);
    expect(h.updateReport).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "r1" },
        data: expect.objectContaining({ approved: false, reviewNote: "Chưa có xác nhận lần mua cuối" }),
      })
    );
  });

  it("tài khoản chỉ xem mở được việc của người khác nhưng không duyệt được", async () => {
    h.isSystemAdmin.mockReturnValue(false);
    h.canViewAllTasks.mockReturnValue(true);
    const res = await GET(new NextRequest("http://test/api/tasks/t1"), { params: { id: "t1" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ manager: false, mine: false });
    expect((await patch({ action: "approve" })).status).toBe(403);
    expect(h.updateTasks).not.toHaveBeenCalled();
  });
});
