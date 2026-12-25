/**
 * Việc gộp trên Giao việc cho mốc tiếp cận khách tiềm năng: mỗi người, mỗi mốc, mỗi ngày hạn đúng MỘT việc
 * (để bot nhắc quá hạn không gửi dồn tin theo từng khách). Mặc định TẮT: chỉ chạy khi PROSPECT_TASKS_ENABLED=1.
 */
import { prisma } from "@hoanggia/db";
import { createTask } from "./tasks-server";
import { MILESTONES } from "./prospect-track";
import { planGroups } from "./prospect-tasks-plan";
import { rowOf, todayVN } from "./prospect-track-data";

const dmy = (d: string) => d.split("-").reverse().join("/");

export async function syncProspectTasks(now = new Date()) {
  const out = { enabled: process.env.PROSPECT_TASKS_ENABLED === "1", created: 0, reused: 0, skipped: 0 };
  if (!out.enabled) return out;
  const today = todayVN(now);
  const owner = await prisma.user.findFirst({ where: { role: "ADMIN", accessLevel: "FULL", active: true }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!owner) return out;
  const prospects = await prisma.leadProspect.findMany({ where: { appOwned: true, track: "ACTIVE", assigneeId: { not: null } } });
  const rows = prospects.map((p) => ({ assigneeId: p.assigneeId!, companyName: p.companyName, ...pick(rowOf(p, today)) }));
  for (const g of planGroups(rows, today)) {
    // Dùng lại: đã có việc theo khoá, hoặc việc tạo tay (loại LEAD, cùng người, cùng ngày hạn, tiêu đề nói về khách tiềm năng).
    const dayStart = new Date(`${g.dueDay}T00:00:00+07:00`);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    const existing = await prisma.task.findFirst({
      where: {
        status: { not: "CANCELLED" },
        OR: [
          { externalId: g.key },
          { assigneeId: g.assigneeId, type: "LEAD", dueAt: { gte: dayStart, lt: dayEnd }, title: { contains: "tiềm năng", mode: "insensitive" } },
        ],
      },
      select: { id: true },
    });
    if (existing) {
      out.reused++;
      continue;
    }
    // Đã từng hoàn thành việc của khoá này thì không mở lại.
    const m = MILESTONES[g.milestone - 1];
    const due17 = new Date(`${g.dueDay}T17:00:00+07:00`);
    const dueAt = due17.getTime() > now.getTime() + 4 * 3600_000 ? due17 : new Date(now.getTime() + 4 * 3600_000);
    try {
      await createTask(
        {
          title: `Mốc ${g.milestone}: ${m.label.split(" (")[0].toLowerCase()} cho ${g.companies.length} khách tiềm năng`,
          description: `Hạn mốc ${dmy(g.dueDay)}. Khách: ${g.companies.slice(0, 15).join("; ")}${g.companies.length > 15 ? "…" : ""}. Ghi từng bước trong tab Khách tiềm năng.`,
          criteria: `Mỗi khách trong danh sách đạt mốc ${g.milestone} (${m.label}) và đã ghi bước trong tab Khách tiềm năng, hoặc có lý do dừng rõ ràng.`,
          type: "LEAD",
          priority: "NORMAL",
          assigneeId: g.assigneeId,
          dueAt,
        },
        { userId: owner.id, actorId: null, label: "Sally", source: "SALLY", externalId: g.key }
      );
      out.created++;
    } catch (e) {
      console.error("prospect task", g.key, e);
      out.skipped++;
    }
  }
  return out;
}

function pick(r: ReturnType<typeof rowOf>) {
  const cur = r.milestones.find((x) => x.n === r.current);
  return { current: r.current, dueAt: cur?.dueAt ?? null };
}

