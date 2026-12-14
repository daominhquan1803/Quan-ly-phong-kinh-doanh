import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@hoanggia/db";
import { requireSession, UnauthorizedError } from "@/lib/rbac";
import { LOST_REASONS } from "@/lib/new-customer";
import { effectiveReason, flagsOf, funnelOf } from "@/lib/weekly-review";

export const dynamic = "force-dynamic";

const monthKey = (q: { year: number; month: number }) => `${q.year}-${String(q.month).padStart(2, "0")}`;

/** Màn Họp tuần: đơn cần bàn (mọi tháng) + tỉ lệ chuyển theo tháng yêu cầu. Cả phòng cùng xem. */
export async function GET(req: NextRequest) {
  try {
    await requireSession();
    const [quotes, users] = await Promise.all([
      prisma.quoteRequest.findMany({ where: { sourceApp: "BAOGIA_APP" } }),
      prisma.user.findMany({ select: { id: true, name: true, quoteAssigneeCode: true } }),
    ]);
    const nameByCode = new Map(users.filter((u) => u.quoteAssigneeCode).map((u) => [u.quoteAssigneeCode as string, u.name]));
    const nameById = new Map(users.map((u) => [u.id, u.name]));
    const nameOf = (code: string | null) => (code ? nameByCode.get(code) ?? code : "(chưa ghi)");

    const now = new Date();
    const items = quotes
      .map((q) => ({ q, flags: flagsOf(q, now) }))
      .filter((x) => x.flags.length > 0)
      .map(({ q, flags }) => ({
        id: q.id,
        code: q.sourceCode,
        customerName: q.customerName,
        product: q.productInterest,
        quantity: [q.quantity, q.unit].filter(Boolean).join(" "),
        assignee: nameOf(q.assigneeRaw),
        statusRaw: q.statusRaw,
        stageSince: q.stageSince,
        nextAction: q.nextAction,
        nextActionAt: q.nextActionAt,
        nextOwner: q.nextOwnerId ? nameById.get(q.nextOwnerId) ?? null : null,
        lastTouchAt: q.followUpAt && q.sourceUpdatedAt && q.followUpAt > q.sourceUpdatedAt ? q.followUpAt : q.sourceUpdatedAt,
        flags,
      }))
      // Quá hẹn lên đầu, rồi đơn đứng lâu nhất.
      .sort(
        (a, b) =>
          Number(b.flags.includes("OVERDUE")) - Number(a.flags.includes("OVERDUE")) ||
          (a.stageSince?.getTime() ?? 0) - (b.stageSince?.getTime() ?? 0)
      );

    const months = [...new Set(quotes.map(monthKey))].sort().reverse();
    const requested = new URL(req.url).searchParams.get("month");
    const month = requested && months.includes(requested) ? requested : months[0] ?? null;
    const inMonth = quotes.filter((q) => monthKey(q) === month);
    const funnel = [...new Set(inMonth.map((q) => nameOf(q.assigneeRaw)))]
      .sort()
      .map((assignee) => ({ assignee, ...funnelOf(inMonth.filter((q) => nameOf(q.assigneeRaw) === assignee)) }));

    const lostCounts = new Map<string, number>();
    for (const q of inMonth.filter((x) => x.status === "LOST")) {
      const label = LOST_REASONS[effectiveReason(q)];
      lostCounts.set(label, (lostCounts.get(label) ?? 0) + 1);
    }

    return NextResponse.json({
      items,
      months,
      month,
      funnel,
      total: funnelOf(inMonth),
      lostReasons: [...lostCounts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
    });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    console.error("weekly-review GET error", err);
    return NextResponse.json({ error: "Không tải được dữ liệu họp tuần" }, { status: 500 });
  }
}
