import {
  prisma,
  DELIVERY_GATE_MIN_MONTHS,
  loadExemptCustomers,
  parseReviewDate,
  type CustomerBuyingPattern,
} from "@hoanggia/db";

export interface PatternActor {
  id: string;
  /** ADMIN mức FULL: đổi có hiệu lực ngay và được duyệt yêu cầu */
  isBoss: boolean;
  isAdmin: boolean;
}

export interface PatternInput {
  buyingPattern: CustomerBuyingPattern;
  seasonMonths?: number[];
  seasonLeadMonths?: number;
  reason?: string;
  reviewDate?: string; // YYYY-MM-DD
}

export class PatternError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const pendingWhere = (customerId: string) => ({ customerId, status: "PENDING" as const, decision: { is: null } });
const badDate = () => new PatternError("Ngày xem lại phải từ hôm nay đến tối đa 180 ngày");

/** Đổi (hoặc xin đổi) kiểu mua. NVKD chỉ khách của mình; đổi về REGULAR không cần duyệt. */
export async function changePattern(actor: PatternActor, customerId: string, input: PatternInput, now: Date = new Date()) {
  const { buyingPattern } = input;
  const seasonMonths = buyingPattern === "SEASONAL" ? Array.from(new Set(input.seasonMonths ?? [])).sort((a, b) => a - b) : [];
  if (buyingPattern === "SEASONAL" && seasonMonths.length === 0) throw new PatternError("Chọn ít nhất 1 tháng mua theo vụ");

  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { salesEmployeeId: true, buyingPattern: true, seasonLeadMonths: true },
  });
  if (!customer || (!actor.isAdmin && customer.salesEmployeeId !== actor.id)) throw new PatternError("Không tìm thấy khách hàng", 404);

  const seasonLeadMonths = input.seasonLeadMonths ?? customer.seasonLeadMonths;
  const reason = input.reason?.trim() ?? "";
  const same = customer.buyingPattern === buyingPattern;
  const toRegular = buyingPattern === "REGULAR";
  const base = { customerId, fromPattern: customer.buyingPattern, toPattern: buyingPattern, seasonMonths, seasonLeadMonths };
  const data = { buyingPattern, seasonMonths, seasonLeadMonths };
  // ADMIN "gia hạn / xác nhận" = giữ kiểu cũ nhưng gửi kèm lý do hoặc ngày xem lại.
  const renew = same && !toRegular && actor.isBoss && !!(reason || input.reviewDate);

  // Chỉ sửa tháng vụ / nhắc trước: không đụng diện miễn chạm.
  if (same && !toRegular && !renew) {
    await prisma.customer.update({ where: { id: customerId }, data });
    return { pending: false };
  }

  if (!toRegular && !actor.isBoss) {
    if (!reason) throw new PatternError("Ghi lý do xin đổi kiểu mua");
    const reviewDate = parseReviewDate(input.reviewDate, now);
    if (!reviewDate) throw badDate();
    // ponytail: kiểm tra rồi tạo, 2 lần bấm cùng lúc có thể ra 2 yêu cầu — ADMIN từ chối bớt.
    if (await prisma.buyingPatternChange.findFirst({ where: pendingWhere(customerId), select: { id: true } })) {
      throw new PatternError("Khách này đang có yêu cầu chờ duyệt", 409);
    }
    await prisma.buyingPatternChange.create({ data: { ...base, status: "PENDING", requestedById: actor.id, reason, reviewDate } });
    return { pending: true };
  }

  const reviewDate = toRegular ? null : parseReviewDate(input.reviewDate, now);
  if (!toRegular && !reviewDate) throw badDate();
  await prisma.$transaction(async (tx) => {
    // Đổi có hiệu lực thì yêu cầu đang chờ coi như đóng.
    for (const p of await tx.buyingPatternChange.findMany({ where: pendingWhere(customerId) })) {
      await tx.buyingPatternChange.create({
        data: {
          customerId, fromPattern: p.fromPattern, toPattern: p.toPattern, status: "REJECTED", requestId: p.id,
          requestedById: p.requestedById, decidedById: actor.id, reason: "Đóng do khách được đổi kiểu mua trực tiếp",
        },
      });
    }
    await tx.customer.update({ where: { id: customerId }, data });
    if (same && toRegular) return;
    await tx.buyingPatternChange.create({
      data: {
        ...base,
        status: toRegular ? "REVERTED" : "APPROVED",
        requestedById: actor.id,
        decidedById: toRegular ? null : actor.id,
        reason: reason || (toRegular ? "Đổi về mua đều đặn" : "Quản trị đổi trực tiếp"),
        reviewDate,
      },
    });
  });
  return { pending: false };
}

/** ADMIN duyệt / từ chối 1 yêu cầu đang chờ, có thể sửa ngày xem lại. */
export async function decidePatternRequest(
  actor: PatternActor,
  requestId: string,
  input: { approve: boolean; reviewDate?: string; note?: string },
  now: Date = new Date()
) {
  if (!actor.isBoss) throw new PatternError("Chỉ quản trị hệ thống được duyệt", 403);
  await prisma.$transaction(async (tx) => {
    const req = await tx.buyingPatternChange.findFirst({
      where: { id: requestId, status: "PENDING", decision: { is: null } },
      include: { customer: { select: { buyingPattern: true } } },
    });
    if (!req) throw new PatternError("Yêu cầu không còn chờ duyệt", 409);
    const reviewDate = input.reviewDate ? parseReviewDate(input.reviewDate, now) : req.reviewDate;
    if (input.approve && (!reviewDate || reviewDate < now)) throw badDate();
    await tx.buyingPatternChange.create({
      data: {
        customerId: req.customerId,
        fromPattern: req.customer.buyingPattern,
        toPattern: req.toPattern,
        status: input.approve ? "APPROVED" : "REJECTED",
        requestedById: req.requestedById,
        decidedById: actor.id,
        reason: input.note?.trim() ? `${req.reason} — Duyệt: ${input.note.trim()}` : req.reason,
        reviewDate,
        seasonMonths: req.seasonMonths,
        seasonLeadMonths: req.seasonLeadMonths,
        requestId: req.id, // unique: hai người bấm cùng lúc thì người sau lỗi
      },
    });
    if (input.approve) {
      await tx.customer.update({
        where: { id: req.customerId },
        data: { buyingPattern: req.toPattern, seasonMonths: req.seasonMonths, seasonLeadMonths: req.seasonLeadMonths },
      });
    }
  });
}

/** Số liệu cho màn ADMIN và báo cáo thứ 6. */
export async function getPatternReport(now: Date = new Date()) {
  const [pending, customers, users] = await Promise.all([
    prisma.buyingPatternChange.findMany({
      where: { status: "PENDING", decision: { is: null } },
      include: { customer: { select: { customerCode: true, customerName: true } } },
      orderBy: { createdAt: "asc" },
    }),
    loadExemptCustomers(prisma, now),
    prisma.user.findMany({ select: { id: true, name: true } }),
  ]);
  const name = new Map(users.map((u) => [u.id, u.name]));
  const who = (id: string | null | undefined) => (id ? (name.get(id) ?? null) : null);
  const rows = customers.map((c) => ({
    customerId: c.id,
    customerCode: c.customerCode,
    customerName: c.customerName,
    salesName: who(c.salesEmployeeId),
    pattern: c.buyingPattern,
    status: c.change?.status ?? null,
    reason: c.change?.reason ?? null,
    requestedBy: who(c.change?.requestedById),
    approvedBy: who(c.change?.decidedById),
    reviewDate: c.change?.reviewDate?.toISOString() ?? null,
    seasonMonths: c.seasonMonths,
    deliveryMonths: c.deliveryMonths,
    expired: c.expired,
    gated: c.gated,
  }));
  return {
    generatedAt: now.toISOString(),
    gateMinMonths: DELIVERY_GATE_MIN_MONTHS,
    pending: pending.map((p) => ({
      id: p.id,
      customerId: p.customerId,
      customerCode: p.customer.customerCode,
      customerName: p.customer.customerName,
      fromPattern: p.fromPattern,
      toPattern: p.toPattern,
      seasonMonths: p.seasonMonths,
      reason: p.reason,
      requestedBy: who(p.requestedById),
      createdAt: p.createdAt.toISOString(),
      reviewDate: p.reviewDate?.toISOString() ?? null,
    })),
    exempt: rows.filter((r) => !r.gated && !r.expired),
    gated: rows.filter((r) => r.gated),
    expired: rows.filter((r) => r.expired && !r.gated),
  };
}

export type PatternReport = Awaited<ReturnType<typeof getPatternReport>>;
