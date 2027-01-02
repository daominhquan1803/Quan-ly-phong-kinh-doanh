import { prisma } from "@hoanggia/db";
import { getKpiMonthlyReport, type KpiMonthlyReportRow } from "./kpi-metrics";
import { getAdminKpi } from "./admin-kpi";
import { getHeadKpi, type HeadKpi } from "./head-kpi";

export type AdminKpi = Awaited<ReturnType<typeof getAdminKpi>>;
/** Dạng đã qua JSON: các trường ngày trong `kpi` là chuỗi ISO. */
export type KpiData = {
  schema: 1;
  sales: KpiMonthlyReportRow[];
  admins: { adminId: string; adminName: string; kpi: AdminKpi }[];
  notes: Record<string, string>;
  /** KPI trưởng phòng — bản chốt trước 01/2027 không có. */
  head?: HeadKpi | null;
};
export type LockInfo = { version: number; lockedAt: string; lockedByName: string };

export class KpiLockError extends Error {
  constructor(message: string, public status: 400 | 409) {
    super(message);
  }
}

const activeWhere = (year: number, month: number) => ({ year, month, reopenedAt: null });

export async function loadLiveData(year: number, month: number): Promise<KpiData> {
  const admins = await prisma.user.findMany({
    where: { role: "ADMIN", accessLevel: "OPERATOR", active: true },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  const [sales, adminKpis, notes] = await Promise.all([
    getKpiMonthlyReport(year, month),
    Promise.all(admins.map(async (a) => ({ adminId: a.id, adminName: a.name, kpi: await getAdminKpi(year, month, a.id) }))),
    prisma.kpiReviewNote.findMany({ where: { year, month }, select: { userId: true, note: true } }),
  ]);
  const data: KpiData = { schema: 1, sales, admins: adminKpis, notes: Object.fromEntries(notes.map((n) => [n.userId, n.note])), head: await getHeadKpi(year, month, sales) };
  return JSON.parse(JSON.stringify(data)) as KpiData;
}

export async function getActiveSnapshot(year: number, month: number): Promise<{ data: KpiData; lock: LockInfo } | null> {
  const s = await prisma.kpiMonthSnapshot.findFirst({ where: activeWhere(year, month) });
  if (!s) return null;
  const by = await prisma.user.findUnique({ where: { id: s.lockedById }, select: { name: true } });
  return { data: s.data as unknown as KpiData, lock: { version: s.version, lockedAt: s.lockedAt.toISOString(), lockedByName: by?.name ?? "—" } };
}

export async function getKpiForMonth(year: number, month: number): Promise<{ data: KpiData; lock: LockInfo | null }> {
  return (await getActiveSnapshot(year, month)) ?? { data: await loadLiveData(year, month), lock: null };
}

export function collectWarnings(data: KpiData, salesCount: number): string[] {
  const out: string[] = [];
  for (const r of data.sales) {
    if (!r.hasManualEntry) out.push(`${r.employeeName}: chưa nhập chỉ tiêu và trọng số tháng này`);
    const sum = r.weightRevenue + r.weightRevenueSX + r.weightNewCustomers + r.weightVisit;
    if (sum !== 70) out.push(`${r.employeeName}: tổng bốn trọng số là ${sum}, khác 70`);
  }
  for (const { adminName, kpi } of data.admins) {
    if (kpi.manual?.documentsPct == null || kpi.manual?.attitudeScore == null) out.push(`${adminName}: chưa chấm tay đủ hồ sơ và thái độ`);
    if (kpi.ratings.length < salesCount) out.push(`${adminName}: mới ${kpi.ratings.length}/${salesCount} NVKD chấm mức hài lòng`);
    const pending = kpi.lateLines.filter((l) => l.reason?.status === "PENDING").length;
    if (pending) out.push(`${adminName}: còn ${pending} lý do giao trễ chờ duyệt`);
  }
  const noCause = data.admins[0]?.kpi.corrections.filter((c) => !c.cause).length ?? 0;
  if (noCause) out.push(`${noCause} hoá đơn thay thế/điều chỉnh chưa gán nguyên nhân`);
  return out;
}

export async function assertMonthOpen(year: number, month: number): Promise<void> {
  const s = await prisma.kpiMonthSnapshot.findFirst({ where: activeWhere(year, month), select: { id: true } });
  if (s) throw new KpiLockError(`KPI tháng ${month}/${year} đã chốt. Mở chốt trước khi sửa.`, 409);
}

export const monthEnded = (year: number, month: number, now: Date) => now.getTime() >= Date.UTC(year, month, 1) - 7 * 3600_000;

export async function lockMonth(year: number, month: number, userId: string, now: Date = new Date()) {
  if (!monthEnded(year, month, now)) throw new KpiLockError("Chỉ chốt được tháng đã kết thúc", 400);
  await assertMonthOpen(year, month);
  const data = await loadLiveData(year, month);
  const { _max } = await prisma.kpiMonthSnapshot.aggregate({ where: { year, month }, _max: { version: true } });
  try {
    return await prisma.kpiMonthSnapshot.create({
      data: { year, month, version: (_max.version ?? 0) + 1, data: data as object, lockedById: userId },
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") throw new KpiLockError("Tháng này vừa được chốt", 409);
    throw err;
  }
}

export async function reopenMonth(year: number, month: number, userId: string, reason: string) {
  const { count } = await prisma.kpiMonthSnapshot.updateMany({
    where: activeWhere(year, month),
    data: { reopenedAt: new Date(), reopenedById: userId, reopenReason: reason },
  });
  if (count === 0) throw new KpiLockError("Tháng này chưa chốt", 409);
}
