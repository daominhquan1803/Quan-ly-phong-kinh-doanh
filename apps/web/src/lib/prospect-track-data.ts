/** Lớp dữ liệu tab "Khách tiềm năng" (theo dõi tiếp cận 3/14/30/60 ngày làm việc). Luật tính hạn: prospect-track.ts. */
import { z } from "zod";
import { prisma } from "@hoanggia/db";
import { evaluate, milestoneReached } from "./prospect-track";
import { leadCustomerCode } from "./lead-care";

export const todayVN = (now = new Date()) => new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const dateOf = (s: string | null | undefined) => (s ? new Date(`${s}T00:00:00.000Z`) : null);

import { RESULTS } from "./prospect-labels";
export { RESULTS, RESULT_LABEL } from "./prospect-labels";

export const stepSchema = z.object({
  stepDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày không hợp lệ"),
  channel: z.enum(["CALL", "ZALO", "EMAIL", "MEET", "OTHER"]),
  contactName: z.string().trim().max(120).optional(),
  contactRole: z.string().trim().max(120).optional(),
  contactInfo: z.string().trim().max(200).optional(),
  result: z.enum(RESULTS),
  note: z.string().trim().max(1000).optional(),
  nextStep: z.string().trim().min(3, "Ghi bước tiếp theo").max(500),
  nextDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ghi ngày hẹn"),
});

export const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("EXTEND"), days: z.number().int().min(1).max(30), reason: z.string().trim().min(3) }),
  z.object({ type: z.literal("PROPOSE_RECLAIM"), note: z.string().trim().optional() }),
  z.object({ type: z.literal("RECLAIM"), note: z.string().trim().optional() }),
  z.object({ type: z.literal("RESTORE") }),
  z.object({ type: z.literal("REASSIGN"), assigneeId: z.string().min(1) }),
  z.object({ type: z.literal("WAIT"), waitUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: z.string().trim().optional() }),
  z.object({ type: z.literal("TO_KEY"), reason: z.enum(["REVENUE", "POTENTIAL", "STRATEGIC"]).default("POTENTIAL") }),
  z.object({ type: z.literal("TO_CUSTOMER") }),
  z.object({ type: z.literal("LOST"), note: z.string().trim().optional() }),
]);

type P = Awaited<ReturnType<typeof prisma.leadProspect.findMany>>[number] & { steps?: { stepDate: Date; result: string; nextStep: string | null; nextDate: Date | null; channel: string }[] };

export function rowOf(p: P, today: string) {
  const ev = evaluate({
    receivedAt: iso(p.receivedAt),
    today,
    done: [iso(p.m1DoneAt), iso(p.m2DoneAt), iso(p.m3DoneAt), iso(p.m4DoneAt)],
    extendDays: p.extendDays,
    track: p.track,
    waitUntil: iso(p.waitUntil),
  });
  const last = p.steps?.[0];
  return {
    id: p.id,
    companyName: p.companyName,
    industry: p.industry,
    area: p.area,
    rank: p.rank,
    score: p.score,
    signal: p.signal,
    assigneeId: p.assigneeId,
    assigneeName: p.assigneeName,
    track: p.track,
    receivedAt: iso(p.receivedAt),
    waitUntil: iso(p.waitUntil),
    extended: !!p.extendedAt,
    extendDays: p.extendDays,
    customerId: p.customerId,
    reclaimNote: p.reclaimNote,
    milestones: ev.milestones,
    current: ev.current,
    overdue: ev.overdue && ["ACTIVE", "WAITING_PROJECT"].includes(p.track),
    worstLate: ev.worstLate,
    lastStep: last ? { date: iso(last.stepDate), result: last.result, channel: last.channel } : null,
    nextStep: last?.nextStep ?? null,
    nextDate: iso(last?.nextDate ?? null),
  };
}

export async function listProspects(session: { user: { id: string; role: string; accessLevel?: string } }) {
  const admin = session.user.role === "ADMIN";
  const rows = await prisma.leadProspect.findMany({
    // DUPLICATE: dòng trùng đã gộp sang người khác, giữ trong cơ sở dữ liệu nhưng không hiện.
    where: { appOwned: true, track: { not: "DUPLICATE" }, ...(admin ? {} : { assigneeId: session.user.id }) },
    include: { steps: { orderBy: [{ stepDate: "desc" }, { createdAt: "desc" }], take: 1 } },
    orderBy: [{ receivedAt: "asc" }, { companyName: "asc" }],
  });
  const today = todayVN();
  // Tên phụ trách lấy theo tài khoản: tên trên Sheet có khi thiếu dấu ("dung", "tung"), làm bộ lọc tách đôi.
  const ids = [...new Set(rows.flatMap((p) => (p.assigneeId ? [p.assigneeId] : [])))];
  const names = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((p) => rowOf({ ...p, assigneeName: names.get(p.assigneeId ?? "") ?? p.assigneeName }, today));
}

export async function getProspectDetail(id: string) {
  const p = await prisma.leadProspect.findUnique({ where: { id }, include: { steps: { orderBy: [{ stepDate: "desc" }, { createdAt: "desc" }] } } });
  if (!p) return null;
  return { ...rowOf(p, todayVN()), contactPerson: p.contactPerson, phone: p.phone, email: p.email, products: p.products, sourceNote: p.sourceNote, steps: p.steps.map((s) => ({ ...s, stepDate: iso(s.stepDate), nextDate: iso(s.nextDate), createdAt: s.createdAt.toISOString() })) };
}

/** NVKD (hoặc quản trị) ghi một bước; bước đạt mốc nào thì đánh dấu mốc đó (và các mốc thấp hơn còn trống) vào ngày của bước. */
export async function addStep(id: string, authorId: string, input: z.infer<typeof stepSchema>) {
  const reached = milestoneReached({ result: input.result, hasContactInfo: !!(input.contactName && input.contactInfo), hasFutureDate: input.nextDate > input.stepDate });
  const p = await prisma.leadProspect.findUniqueOrThrow({ where: { id } });
  const data: Record<string, unknown> = {};
  const day = dateOf(input.stepDate);
  const cols = ["m1DoneAt", "m2DoneAt", "m3DoneAt", "m4DoneAt"] as const;
  for (let n = 1; n <= reached; n++) if (!p[cols[n - 1]]) data[cols[n - 1]] = day;
  if (input.result === "WAIT_PROJECT") Object.assign(data, { track: "WAITING_PROJECT", waitUntil: dateOf(input.nextDate) });
  else if (input.result === "NOT_FIT") Object.assign(data, { track: "RECLAIM_PROPOSED", reclaimNote: input.note ?? "Không phù hợp / đã có NCC" });
  else if (p.track === "WAITING_PROJECT") Object.assign(data, { track: "ACTIVE", waitUntil: null });
  await prisma.$transaction([
    prisma.leadProspectStep.create({
      data: { prospectId: id, authorId, stepDate: day!, channel: input.channel, contactName: input.contactName || null, contactRole: input.contactRole || null, contactInfo: input.contactInfo || null, result: input.result, note: input.note || null, nextStep: input.nextStep, nextDate: dateOf(input.nextDate), milestone: reached || null },
    }),
    prisma.leadProspect.update({ where: { id }, data }),
  ]);
  return { reached };
}

export async function ensureCustomer(id: string): Promise<string> {
  const p = await prisma.leadProspect.findUniqueOrThrow({ where: { id } });
  if (p.customerId) return p.customerId;
  const byKey = await prisma.customer.findUnique({ where: { leadKey: p.sourceKey }, select: { id: true } });
  let customerId = byKey?.id;
  if (!customerId) {
    const taken = new Set((await prisma.customer.findMany({ where: { customerCode: { startsWith: "KHM-" } }, select: { customerCode: true } })).map((c) => c.customerCode));
    const made = await prisma.customer.create({
      data: { customerCode: leadCustomerCode(p.sourceKey, taken), customerName: p.companyName, salesEmployeeId: p.assigneeId, source: "SHEET_LEAD", leadKey: p.sourceKey, contactPerson: p.contactPerson, contactPhone: p.phone, email: p.email, province: p.area },
      select: { id: true },
    });
    customerId = made.id;
  }
  await prisma.leadProspect.update({ where: { id }, data: { customerId } });
  return customerId;
}

/** Thao tác của quản trị: gia hạn (1 lần), đề xuất/thu hồi, giao lại, chờ dự án, chuyển trọng điểm / nạp danh sách khách. */
export async function applyAction(id: string, byId: string, a: z.infer<typeof actionSchema>) {
  const p = await prisma.leadProspect.findUniqueOrThrow({ where: { id } });
  const log = (kind: string, note: string) =>
    prisma.leadProspectStep.create({ data: { prospectId: id, authorId: byId, stepDate: dateOf(todayVN())!, channel: "OTHER", result: "OTHER", note, kind } });
  switch (a.type) {
    case "EXTEND":
      if (p.extendedAt) throw new Error("Khách này đã gia hạn 1 lần");
      await prisma.$transaction([prisma.leadProspect.update({ where: { id }, data: { extendedAt: new Date(), extendDays: a.days, extendReason: a.reason } }), log("EXTEND", `Gia hạn ${a.days} ngày làm việc: ${a.reason}`)]);
      return;
    case "PROPOSE_RECLAIM":
      await prisma.$transaction([prisma.leadProspect.update({ where: { id }, data: { track: "RECLAIM_PROPOSED", reclaimNote: a.note ?? null } }), log("RECLAIM", `Đề xuất thu hồi${a.note ? `: ${a.note}` : ""}`)]);
      return;
    case "RECLAIM":
      await prisma.$transaction([prisma.leadProspect.update({ where: { id }, data: { track: "RECLAIMED", reclaimNote: a.note ?? p.reclaimNote } }), log("RECLAIM", `Thu hồi${a.note ? `: ${a.note}` : ""}`)]);
      return;
    case "RESTORE":
      await prisma.$transaction([prisma.leadProspect.update({ where: { id }, data: { track: "ACTIVE", reclaimNote: null } }), log("RECLAIM", "Giữ lại, không thu hồi")]);
      return;
    case "REASSIGN": {
      const u = await prisma.user.findUniqueOrThrow({ where: { id: a.assigneeId }, select: { id: true, name: true } });
      // Người mới nhận: tính lại hạn từ ngày giao, bỏ mốc cũ, gia hạn mới được cấp lại.
      await prisma.$transaction([
        prisma.leadProspect.update({ where: { id }, data: { assigneeId: u.id, assigneeName: u.name, track: "ACTIVE", receivedAt: dateOf(todayVN()), m1DoneAt: null, m2DoneAt: null, m3DoneAt: null, m4DoneAt: null, extendedAt: null, extendDays: null, extendReason: null, reclaimNote: null } }),
        log("REASSIGN", `Giao lại cho ${u.name}, tính hạn từ ${todayVN()}`),
        ...(p.customerId ? [prisma.customer.update({ where: { id: p.customerId }, data: { salesEmployeeId: u.id } })] : []),
      ]);
      return;
    }
    case "WAIT":
      await prisma.$transaction([prisma.leadProspect.update({ where: { id }, data: { track: "WAITING_PROJECT", waitUntil: dateOf(a.waitUntil) } }), log("WAIT", `Chờ dự án, xem lại ${a.waitUntil}${a.note ? `: ${a.note}` : ""}`)]);
      return;
    case "LOST":
      await prisma.$transaction([prisma.leadProspect.update({ where: { id }, data: { track: "LOST", reclaimNote: a.note ?? null } }), log("LOST", `Dừng${a.note ? `: ${a.note}` : ""}`)]);
      return;
    case "TO_CUSTOMER": {
      const customerId = await ensureCustomer(id);
      await log("KEY", "Nạp vào Danh sách khách hàng");
      return { customerId };
    }
    case "TO_KEY": {
      const customerId = await ensureCustomer(id);
      const cur = await prisma.keyAccount.findFirst({ where: { customerId, removedAt: null }, select: { id: true } });
      if (!cur) await prisma.keyAccount.create({ data: { customerId, reason: a.reason } });
      await prisma.$transaction([prisma.leadProspect.update({ where: { id }, data: { track: "KEY" } }), log("KEY", "Chuyển thành khách trọng điểm")]);
      return { customerId };
    }
  }
}

/** Chốt chuyển: nhận khách đang có trên Sheet về app, tính hạn từ `receivedAt`. Ngày liên hệ đã có trên Sheet được ghi thành bước đầu (đạt mốc 1). Chạy lại không đổi khách đã nhận. */
export async function adoptExisting(byId: string, receivedAt: string) {
  // Chỉ lấy dòng của lần đồng bộ mới nhất: dòng lô cũ đã bị sửa tên/xoá trên Sheet, nhận vào sẽ thành thẻ đôi (anh Quân 25/12/2026).
  const latest = await prisma.leadProspect.findFirst({ where: { importBatchId: { not: null } }, orderBy: { importBatchId: "desc" }, select: { importBatchId: true } });
  if (!latest) return { adopted: 0 };
  const rows = await prisma.leadProspect.findMany({ where: { appOwned: false, assigneeId: { not: null }, importBatchId: latest.importBatchId } });
  let adopted = 0;
  for (const p of rows) {
    const contacted = p.contactDate;
    await prisma.$transaction([
      prisma.leadProspect.update({ where: { id: p.id }, data: { appOwned: true, receivedAt: dateOf(receivedAt), ...(contacted ? { m1DoneAt: contacted } : {}) } }),
      ...(contacted
        ? [prisma.leadProspectStep.create({ data: { prospectId: p.id, authorId: byId, stepDate: contacted, channel: p.channel?.toLowerCase().includes("goi") || p.channel?.toLowerCase().includes("dien") ? "CALL" : "ZALO", contactName: p.contactPerson, contactInfo: p.phone ?? p.email, result: p.resultKind === "REACHED" ? "REACHED" : "OTHER", note: [p.result, p.note].filter(Boolean).join(" | ") || "Ghi từ Google Sheet trước ngày chuyển", nextStep: p.nextStep, nextDate: p.nextDate, kind: "STEP" } })]
        : []),
    ]);
    adopted++;
  }
  return { adopted };
}

/** Số khách còn chờ chuyển (cùng điều kiện với adoptExisting: có NVKD, chưa appOwned, thuộc lần đồng bộ mới nhất): nút "Chuyển sang app" hiện khi > 0. */
export async function countPendingAdopt() {
  const latest = await prisma.leadProspect.findFirst({ where: { importBatchId: { not: null } }, orderBy: { importBatchId: "desc" }, select: { importBatchId: true } });
  if (!latest) return 0;
  return prisma.leadProspect.count({ where: { appOwned: false, assigneeId: { not: null }, importBatchId: latest.importBatchId } });
}
