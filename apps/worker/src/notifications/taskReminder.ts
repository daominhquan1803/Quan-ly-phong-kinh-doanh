import { prisma } from "@hoanggia/db";
import { logger } from "../logger";

// Nhắc việc "Giao việc" (chạy mỗi 15 phút). Tin được gửi Zalo bởi zaloDispatch như mọi Notification khác.
const DAY_MS = 86_400_000;

export function vnClock(now: Date) {
  const d = new Date(now.getTime() + 7 * 3600_000);
  return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours(), sunday: d.getUTCDay() === 0 };
}

export interface ReminderTask {
  dueAt: Date;
  dueSoonSentAt: Date | null;
  overdueSentOn: string | null;
}

/** Việc còn mở (chưa Báo xong) cần nhắc gì lúc này. */
export function reminderFor(t: ReminderTask, now: Date): "DUE_SOON" | "OVERDUE" | null {
  const { day, hour, sunday } = vnClock(now);
  if (hour < 7 || hour >= 20) return null;
  const left = t.dueAt.getTime() - now.getTime();
  if (left > 0) return left <= DAY_MS && !t.dueSoonSentAt ? "DUE_SOON" : null;
  if (sunday || t.overdueSentOn === day) return null;
  // Lần đầu quá hạn: nhắc ngay. Các ngày sau: từ 8h.
  return t.overdueSentOn === null || hour >= 8 ? "OVERDUE" : null;
}

const fmt = (d: Date) =>
  new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);

const OPEN = ["NEW", "IN_PROGRESS", "RETURNED"] as ("NEW" | "IN_PROGRESS" | "RETURNED")[];

async function remindAssignees(now: Date): Promise<number> {
  const tasks = await prisma.task.findMany({
    where: { status: { in: OPEN }, dueAt: { lte: new Date(now.getTime() + DAY_MS) }, assignee: { active: true } },
    select: { id: true, title: true, assigneeId: true, dueAt: true, dueSoonSentAt: true, overdueSentOn: true },
  });
  const { day } = vnClock(now);
  let sent = 0;
  for (const t of tasks) {
    const kind = reminderFor(t, now);
    if (!kind) continue;
    const soon = kind === "DUE_SOON";
    // Giữ chỗ trước rồi mới tạo tin: chạy chồng cũng không gửi đôi.
    const claim = await prisma.task.updateMany({
      where: { id: t.id, ...(soon ? { dueSoonSentAt: null } : { OR: [{ overdueSentOn: null }, { overdueSentOn: { not: day } }] }) },
      data: soon ? { dueSoonSentAt: now } : { overdueSentOn: day },
    });
    if (claim.count !== 1) continue;
    await prisma.notification.create({
      data: {
        userId: t.assigneeId,
        type: soon ? "TASK_DUE_SOON" : "TASK_OVERDUE",
        title: `${soon ? "Sắp đến hạn" : "Quá hạn"}: ${t.title}`,
        message: `Hạn ${fmt(t.dueAt)}. Làm xong thì vào app bấm Báo xong.`,
        link: `/giao-viec?id=${t.id}`,
      },
    });
    sent++;
  }
  return sent;
}

/** Một tin gộp mỗi sáng từ 8h (trừ Chủ nhật) cho trưởng phòng: việc quá hạn theo người + việc chờ duyệt quá 24h. */
async function digestManagers(now: Date): Promise<number> {
  const { day, hour, sunday } = vnClock(now);
  if (sunday || hour < 8 || hour >= 20) return 0;
  const [overdue, waiting] = await Promise.all([
    prisma.task.findMany({
      where: { status: { in: OPEN }, dueAt: { lt: now } },
      select: { title: true, assignee: { select: { name: true } } },
      orderBy: { dueAt: "asc" },
    }),
    prisma.task.count({ where: { status: "SUBMITTED", submittedAt: { lt: new Date(now.getTime() - DAY_MS) } } }),
  ]);
  if (!overdue.length && !waiting) return 0;

  const byPerson = new Map<string, string[]>();
  for (const t of overdue) byPerson.set(t.assignee.name, [...(byPerson.get(t.assignee.name) ?? []), t.title]);
  const lines = [...byPerson].map(([name, titles]) => `${name} (${titles.length}): ${titles.slice(0, 3).join("; ")}${titles.length > 3 ? "…" : ""}`);
  if (waiting) lines.push(`Chờ anh duyệt quá 24h: ${waiting} việc.`);

  const type = overdue.length ? "TASK_OVERDUE_MANAGER" : "TASK_REVIEW_PENDING";
  const title = overdue.length ? `Giao việc: ${overdue.length} việc quá hạn` : `Giao việc: ${waiting} việc chờ duyệt`;
  const managers = await prisma.user.findMany({ where: { role: "ADMIN", accessLevel: "FULL", active: true }, select: { id: true } });
  const since = new Date(`${day}T00:00:00+07:00`);
  let sent = 0;
  for (const m of managers) {
    const already = await prisma.notification.findFirst({
      where: { userId: m.id, type: { in: ["TASK_OVERDUE_MANAGER", "TASK_REVIEW_PENDING"] }, createdAt: { gte: since } },
      select: { id: true },
    });
    if (already) continue;
    await prisma.notification.create({ data: { userId: m.id, type, title, message: lines.join("\n").slice(0, 1500), link: "/giao-viec" } });
    sent++;
  }
  return sent;
}

export async function runTaskReminders(now: Date = new Date()): Promise<void> {
  const sent = (await remindAssignees(now)) + (await digestManagers(now));
  if (sent) logger.info(`Giao việc: tạo ${sent} thông báo nhắc.`);
}
