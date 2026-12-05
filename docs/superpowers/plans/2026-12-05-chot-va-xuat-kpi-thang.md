# Chốt KPI tháng và xuất Excel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (hoặc subagent-driven-development) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quản trị hệ thống chốt KPI một tháng và xuất phiếu đánh giá Excel trên app.

**Architecture:** Bảng `KpiMonthSnapshot` lưu kết quả tính dạng JSON. `lib/kpi-snapshot.ts` đọc bản chốt hoặc tính trực tiếp. `lib/kpi-export.ts` là hàm thuần dựng Excel từ cùng một dạng dữ liệu.

**Tech Stack:** Next.js route handlers, Prisma/PostgreSQL, ExcelJS 4, zod, TanStack Query, vitest.

**Spec:** `docs/superpowers/specs/2026-12-05-chot-va-xuat-kpi-thang-design.md`

## Global Constraints

- Chỉ ADMIN mức FULL được chốt, mở chốt, ghi nhận xét (`requireSystemAdmin()`).
- Chỉ chốt tháng đã kết thúc theo giờ Việt Nam.
- Cảnh báo không chặn chốt. Mở chốt bắt buộc có lý do. Không xoá bản chốt cũ.
- Tháng đã chốt: API chỉ tiêu KPI, chấm tay Admin, chấm hài lòng (POST và DELETE), nhận xét trả 409.
- Không đổi công thức tính điểm. Không đổi `/api/internal/*`.
- Tên file `Danh_gia_KPI_PKD1_T{tháng}-{năm}.xlsx`, tạm tính thêm `_TAM-TINH`.
- Số liệu KPI là dữ liệu nhân sự: không giao AI ngoài, test chỉ dùng dữ liệu giả.
- Chữ trên giao diện và file bằng tiếng Việt.
- Chạy lệnh từ `apps/web` trừ khi ghi khác. Commit chỉ khi anh Quân cho phép. Không push, không deploy.

---

### Task 1: Bảng dữ liệu

**Files:**
- Modify: `packages/db/prisma/schema.prisma` (thêm sau `model AdminSatisfactionRating`)
- Create: `packages/db/prisma/migrations/20261205140000_kpi_snapshots/migration.sql`

**Interfaces:** Produces `prisma.kpiMonthSnapshot`, `prisma.kpiReviewNote` (unique `year_month_userId`).

- [ ] **Step 1: Thêm model**

```prisma
/// Bản chốt KPI tháng. Bản hiệu lực: reopenedAt = null (partial unique index trong migration).
model KpiMonthSnapshot {
  id           String    @id @default(cuid())
  year         Int
  month        Int
  version      Int
  data         Json
  lockedAt     DateTime  @default(now())
  lockedById   String
  reopenedAt   DateTime?
  reopenedById String?
  reopenReason String?

  @@unique([year, month, version])
  @@map("kpi_month_snapshots")
}

/// Nhận xét đánh giá KPI, mỗi người mỗi tháng một ô.
model KpiReviewNote {
  id          String   @id @default(cuid())
  year        Int
  month       Int
  userId      String
  note        String
  updatedById String
  updatedAt   DateTime @default(now()) @updatedAt

  @@unique([year, month, userId])
  @@map("kpi_review_notes")
}
```

- [ ] **Step 2: Viết migration**

```sql
CREATE TABLE "kpi_month_snapshots" (
  "id" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "version" INTEGER NOT NULL,
  "data" JSONB NOT NULL,
  "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedById" TEXT NOT NULL,
  "reopenedAt" TIMESTAMP(3),
  "reopenedById" TEXT,
  "reopenReason" TEXT,
  CONSTRAINT "kpi_month_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "kpi_month_snapshots_year_month_version_key" ON "kpi_month_snapshots"("year", "month", "version");
CREATE UNIQUE INDEX "kpi_month_snapshots_active_key" ON "kpi_month_snapshots"("year", "month") WHERE "reopenedAt" IS NULL;

CREATE TABLE "kpi_review_notes" (
  "id" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "userId" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "updatedById" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "kpi_review_notes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "kpi_review_notes_year_month_userId_key" ON "kpi_review_notes"("year", "month", "userId");
```

- [ ] **Step 3: Sinh client và áp vào DB local**

Từ `packages/db`: `npx prisma generate` rồi `npx prisma migrate deploy` (DB Docker local). Nếu `EPERM`: dừng dev server đang giữ file.
Expected: "1 migration applied" cho `20261205140000_kpi_snapshots` (DB local cũ có thể áp thêm các migration trước).

- [ ] **Step 4: Commit** `feat: bang chot KPI thang va nhan xet`

---

### Task 2: `lib/kpi-snapshot.ts`

**Files:**
- Create: `apps/web/src/lib/kpi-snapshot.ts`
- Test: `apps/web/src/lib/kpi-snapshot.test.ts`

**Interfaces:**
- Consumes: Task 1; `getKpiMonthlyReport(year, month)`, `getAdminKpi(year, month, adminId)`.
- Produces:
  - `type KpiData = { schema: 1; sales: KpiMonthlyReportRow[]; admins: { adminId: string; adminName: string; kpi: AdminKpi }[]; notes: Record<string, string> }`
  - `type LockInfo = { version: number; lockedAt: string; lockedByName: string }`
  - `getActiveSnapshot(year, month): Promise<{ data: KpiData; lock: LockInfo } | null>`
  - `getKpiForMonth(year, month): Promise<{ data: KpiData; lock: LockInfo | null }>`
  - `loadLiveData(year, month): Promise<KpiData>`
  - `collectWarnings(data: KpiData, salesCount: number): string[]`
  - `lockMonth(year, month, userId, now?)`, `reopenMonth(year, month, userId, reason)`
  - `assertMonthOpen(year, month): Promise<void>`
  - `class KpiLockError extends Error { status: 400 | 409 }`

- [ ] **Step 1: Test thất bại**

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  findFirst: vi.fn(), aggregate: vi.fn(), create: vi.fn(), updateMany: vi.fn(),
  users: vi.fn(), user: vi.fn(), notes: vi.fn(), sales: vi.fn(), admin: vi.fn(),
}));
vi.mock("@hoanggia/db", () => ({
  prisma: {
    kpiMonthSnapshot: { findFirst: h.findFirst, aggregate: h.aggregate, create: h.create, updateMany: h.updateMany },
    kpiReviewNote: { findMany: h.notes },
    user: { findMany: h.users, findUnique: h.user },
  },
}));
vi.mock("./kpi-metrics", () => ({ getKpiMonthlyReport: h.sales }));
vi.mock("./admin-kpi", () => ({ getAdminKpi: h.admin }));

import { collectWarnings, getKpiForMonth, lockMonth, reopenMonth, assertMonthOpen, type KpiData } from "./kpi-snapshot";

const AFTER = new Date("2026-11-02T00:00:00Z");
const row = (o: object = {}) => ({ employeeId: "s1", employeeName: "NV A", hasManualEntry: true, weightRevenue: 30, weightRevenueSX: 20, weightNewCustomers: 10, weightVisit: 10, ...o });
const adminKpi = (o: object = {}) => ({ manual: { documentsPct: "100", attitudeScore: "4" }, corrections: [], ratings: [{}], lateLines: [], ...o });
const data = (sales: object, kpi: object) => ({ schema: 1, sales: [sales], admins: [{ adminId: "a1", adminName: "AD", kpi }], notes: {} }) as unknown as KpiData;

beforeEach(() => {
  vi.clearAllMocks();
  h.findFirst.mockResolvedValue(null);
  h.aggregate.mockResolvedValue({ _max: { version: null } });
  h.users.mockResolvedValue([{ id: "a1", name: "AD" }]);
  h.notes.mockResolvedValue([{ userId: "s1", note: "Tốt" }]);
  h.sales.mockResolvedValue([row()]);
  h.admin.mockResolvedValue(adminKpi());
});

describe("kpi-snapshot", () => {
  it("không cảnh báo khi đủ dữ liệu", () => {
    expect(collectWarnings(data(row(), adminKpi()), 1)).toEqual([]);
  });

  it("cảnh báo đủ các mục thiếu", () => {
    const w = collectWarnings(
      data(row({ hasManualEntry: false, weightVisit: 20 }), adminKpi({ manual: null, corrections: [{ cause: null }], ratings: [], lateLines: [{ reason: { status: "PENDING" } }] })),
      3
    );
    expect(w).toHaveLength(6);
  });

  it("có bản chốt thì không tính lại", async () => {
    h.findFirst.mockResolvedValue({ version: 1, lockedAt: AFTER, lockedById: "u", data: data(row(), adminKpi()) });
    h.user.mockResolvedValue({ name: "Quân" });
    const r = await getKpiForMonth(2026, 10);
    expect(r.lock?.lockedByName).toBe("Quân");
    expect(h.sales).not.toHaveBeenCalled();
  });

  it("chốt lại tăng version, lưu nhận xét", async () => {
    h.aggregate.mockResolvedValue({ _max: { version: 2 } });
    await lockMonth(2026, 10, "u", AFTER);
    const d = h.create.mock.calls[0][0].data;
    expect(d.version).toBe(3);
    expect(d.data.notes).toEqual({ s1: "Tốt" });
  });

  it("chặn chốt tháng chưa kết thúc (giờ VN) và tháng đã chốt", async () => {
    await expect(lockMonth(2026, 10, "u", new Date("2026-10-31T16:59:00Z"))).rejects.toMatchObject({ status: 400 });
    h.findFirst.mockResolvedValue({ id: "x" });
    await expect(lockMonth(2026, 10, "u", AFTER)).rejects.toMatchObject({ status: 409 });
    await expect(assertMonthOpen(2026, 10)).rejects.toMatchObject({ status: 409 });
  });

  it("mở chốt tháng chưa chốt -> 409", async () => {
    h.updateMany.mockResolvedValue({ count: 0 });
    await expect(reopenMonth(2026, 10, "u", "sai số")).rejects.toMatchObject({ status: 409 });
  });
});
```

- [ ] **Step 2:** `npx vitest run src/lib/kpi-snapshot.test.ts` — Expected: FAIL, không tìm thấy module.

- [ ] **Step 3: Cài đặt**

```ts
import { prisma } from "@hoanggia/db";
import { getKpiMonthlyReport, type KpiMonthlyReportRow } from "./kpi-metrics";
import { getAdminKpi } from "./admin-kpi";

export type AdminKpi = Awaited<ReturnType<typeof getAdminKpi>>;
/** Dạng đã qua JSON: các trường ngày trong `kpi` là chuỗi ISO. */
export type KpiData = {
  schema: 1;
  sales: KpiMonthlyReportRow[];
  admins: { adminId: string; adminName: string; kpi: AdminKpi }[];
  notes: Record<string, string>;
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
  const data: KpiData = { schema: 1, sales, admins: adminKpis, notes: Object.fromEntries(notes.map((n) => [n.userId, n.note])) };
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
```

- [ ] **Step 4:** chạy lại test — Expected: 6 PASS.
- [ ] **Step 5: Commit** `feat: lop chot KPI thang`

---

### Task 3: `lib/kpi-export.ts`

**Files:**
- Create: `apps/web/src/lib/kpi-export.ts`
- Test: `apps/web/src/lib/kpi-export.test.ts`

**Interfaces:**
- Consumes: `KpiData`, `LockInfo` (Task 2); `DELAY_CATEGORIES`, `CORRECTION_CAUSES` từ `./admin-kpi`.
- Produces:
  - `type Scope = { kind: "all" } | { kind: "admin"; adminId: string } | { kind: "sales"; employeeId: string }`
  - `scopeData(data: KpiData, scope: Scope): KpiData`
  - `buildKpiWorkbook(args: { year: number; month: number; data: KpiData; scope: Scope; lock: LockInfo | null; now?: Date }): Promise<Buffer>` — tự gọi `scopeData`.
  - `kpiFileName(year: number, month: number, locked: boolean): string`

- [ ] **Step 1: Test thất bại**

```ts
import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import { buildKpiWorkbook, kpiFileName, type Scope } from "./kpi-export";
import type { KpiData } from "./kpi-snapshot";

const sale = (id: string, name: string) => ({
  employeeId: id, employeeName: name, targetRevenue: 100, actualRevenue: 90, weightRevenue: 30, scoreRevenue: 27, revenueBonus: 0,
  targetRevenueSX: 50, actualRevenueSX: 25, weightRevenueSX: 20, scoreSX: 10, revenueSXBonus: 0,
  targetNewCustomers: 4, actualNewCustomers: 2, weightNewCustomers: 10, scoreNewCustomers: 5,
  visitTarget: 8, approvedVisitCount: 8, weightVisit: 10, scoreVisit: 10,
  debtOverduePct: 10, debtCollectionRatePct: 70, scoreDebtOverdue: 10, scoreDebtCollection: 7,
  violationCount: 0, scoreAttitude: 2, scoreWeek: 4, defectPenalty: 2, carePenalty: 0, profilePenalty: 0,
  totalScore: 73, grade: "C", gradeLabel: "C - Khá", bonusSuggestion: "50% mức thưởng KPI",
});
const kpi = { total: 12, grade: "F", label: "F - Chưa đạt", items: [{ key: "sales", label: "Doanh số", detail: "x", score: 12, max: 15 }], weeks: [], lateLines: [], corrections: [], ratings: [], manual: null };
const data = { schema: 1, sales: [sale("s1", "NV Một"), sale("s2", "NV Hai")], admins: [{ adminId: "a1", adminName: "AD", kpi }], notes: { s1: "Cố gắng" } } as unknown as KpiData;

async function open(scope: Scope, locked = true) {
  const buf = await buildKpiWorkbook({ year: 2026, month: 11, data, scope, lock: locked ? { version: 1, lockedAt: "2026-12-02T00:00:00Z", lockedByName: "Q" } : null });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  return wb;
}
const text = (wb: ExcelJS.Workbook) => {
  const out: string[] = [];
  wb.eachSheet((ws) => { out.push(ws.name); ws.eachRow((r) => r.eachCell((c) => out.push(String(c.text)))); });
  return out.join("|");
};

describe("buildKpiWorkbook", () => {
  it("phạm vi cả phòng đủ sheet", async () => {
    const wb = await open({ kind: "all" });
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Tổng hợp", "NV Một", "NV Hai", "Admin kinh doanh", "Admin - điểm tuần", "Admin - giao trễ"]);
    expect(text(wb)).toContain("Cố gắng");
    expect(text(wb)).not.toContain("TẠM TÍNH");
  });

  it("công thức tổng khớp totalScore", async () => {
    const ws = (await open({ kind: "all" })).getWorksheet("NV Một")!;
    let found: ExcelJS.CellFormulaValue | undefined;
    let sum = 0, minus = 0;
    ws.eachRow((r) => {
      const label = String(r.getCell(2).text);
      if (typeof r.getCell(1).value === "number") sum += Number(r.getCell(7).value);
      if (label.startsWith("Trừ:")) minus += Number(r.getCell(7).value);
      if (label === "TỔNG ĐIỂM") found = r.getCell(7).value as ExcelJS.CellFormulaValue;
    });
    expect(found?.result).toBe(73);
    expect(sum - minus).toBe(73);
  });

  it("NVKD chỉ thấy phiếu mình", async () => {
    const wb = await open({ kind: "sales", employeeId: "s2" });
    expect(wb.worksheets.map((w) => w.name)).toEqual(["NV Hai"]);
    expect(text(wb)).not.toContain("NV Một");
  });

  it("Admin chỉ thấy phiếu Admin; tạm tính có nhãn", async () => {
    const wb = await open({ kind: "admin", adminId: "a1" }, false);
    expect(wb.worksheets[0].name).toBe("Admin kinh doanh");
    expect(text(wb)).not.toContain("NV Một");
    expect(text(wb)).toContain("TẠM TÍNH");
  });

  it("tên file", () => {
    expect(kpiFileName(2026, 11, true)).toBe("Danh_gia_KPI_PKD1_T11-2026.xlsx");
    expect(kpiFileName(2026, 11, false)).toBe("Danh_gia_KPI_PKD1_T11-2026_TAM-TINH.xlsx");
  });
});
```

- [ ] **Step 2:** `npx vitest run src/lib/kpi-export.test.ts` — Expected: FAIL.

- [ ] **Step 3: Cài đặt**

```ts
import ExcelJS from "exceljs";
import { CORRECTION_CAUSES, DELAY_CATEGORIES } from "./admin-kpi";
import type { KpiData, LockInfo } from "./kpi-snapshot";

export type Scope = { kind: "all" } | { kind: "admin"; adminId: string } | { kind: "sales"; employeeId: string };

export const kpiFileName = (year: number, month: number, locked: boolean) => `Danh_gia_KPI_PKD1_T${month}-${year}${locked ? "" : "_TAM-TINH"}.xlsx`;

export function scopeData(data: KpiData, scope: Scope): KpiData {
  if (scope.kind === "all") return data;
  const sales = scope.kind === "sales" ? data.sales.filter((s) => s.employeeId === scope.employeeId) : [];
  const admins = scope.kind === "admin" ? data.admins.filter((a) => a.adminId === scope.adminId) : [];
  const ids = new Set([...sales.map((s) => s.employeeId), ...admins.map((a) => a.adminId)]);
  return { schema: 1, sales, admins, notes: Object.fromEntries(Object.entries(data.notes).filter(([k]) => ids.has(k))) };
}

const MONEY = "#,##0";
const DELAY_STATUS: Record<string, string> = { PENDING: "Chờ duyệt", APPROVED: "Đã duyệt", REJECTED: "Từ chối" };
const thin = { style: "thin" as const, color: { argb: "FFBFBFBF" } };
const border = { top: thin, left: thin, bottom: thin, right: thin };

const vnDate = (v: Date | string | null | undefined) =>
  v ? new Date(new Date(v).getTime() + 7 * 3600_000).toISOString().slice(0, 10).split("-").reverse().join("/") : "";
const ratio = (a: number, t: number | null) => (t != null && t > 0 ? a / t : "—");

function sheet(wb: ExcelJS.Workbook, name: string, widths: number[]) {
  const ws = wb.addWorksheet(name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31), {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  ws.columns = widths.map((width) => ({ width }));
  return ws;
}
function merged(ws: ExcelJS.Worksheet, value: string, n: number, font: Partial<ExcelJS.Font>, align: "left" | "center" = "center") {
  const r = ws.addRow([value]);
  ws.mergeCells(r.number, 1, r.number, n);
  r.getCell(1).font = font;
  r.getCell(1).alignment = { horizontal: align, vertical: "top", wrapText: true };
  return r;
}
function row(ws: ExcelJS.Worksheet, values: unknown[], opt: { head?: boolean; bold?: boolean; fmt?: Record<number, string> } = {}) {
  const r = ws.addRow(values);
  for (let i = 1; i <= values.length; i++) {
    const c = r.getCell(i);
    c.border = border;
    c.alignment = { vertical: "middle", wrapText: true, ...(opt.head ? { horizontal: "center" as const } : {}) };
    if (opt.head) {
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    } else if (opt.bold) {
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDDEBF7" } };
      c.font = { bold: true };
    }
    if (!opt.head && opt.fmt?.[i]) c.numFmt = opt.fmt[i];
  }
  return r;
}
function sign(ws: ExcelJS.Worksheet, cols: number[]) {
  ws.addRow([]);
  const r = ws.addRow([]);
  ["Người được đánh giá", "Trưởng phòng", "Giám đốc"].forEach((name, i) => {
    r.getCell(cols[i]).value = name;
    r.getCell(cols[i]).font = { bold: true };
    r.getCell(cols[i]).alignment = { horizontal: "center" };
  });
}

export async function buildKpiWorkbook(args: { year: number; month: number; data: KpiData; scope: Scope; lock: LockInfo | null; now?: Date }): Promise<Buffer> {
  const { year, month, lock, scope } = args;
  const data = scopeData(args.data, scope);
  const asOf = vnDate(lock ? lock.lockedAt : args.now ?? new Date());
  const period = `THÁNG ${month}/${year}`;
  const sub = lock ? `Tháng ${month}/${year} · Đã chốt ngày ${asOf} bởi ${lock.lockedByName}` : `Tháng ${month}/${year} · TẠM TÍNH · Số liệu ngày ${asOf}`;
  const debtNote = `Nợ quá hạn và Thu hồi nợ (20đ) tính theo công nợ tại ngày ${asOf}, không phải số cuối tháng ${month}.`;
  const trial = year === 2026 && month === 10;
  const wb = new ExcelJS.Workbook();
  const title = (ws: ExcelJS.Worksheet, value: string, n: number) => {
    merged(ws, value, n, { bold: true, size: 14, color: { argb: "FF1F4E78" } });
    merged(ws, sub, n, { italic: true, size: 10 });
    ws.addRow([]);
  };
  const small = { italic: true, size: 9 };

  if (scope.kind === "all") {
    const ws = sheet(wb, "Tổng hợp", [6, 26, 11, 11, 10, 10, 10, 11, 10, 10, 9, 10, 15, 22]);
    title(ws, `BẢNG TỔNG HỢP ĐÁNH GIÁ KPI KINH DOANH – ${period}`, 14);
    row(ws, ["STT", "Nhân viên", "Doanh số", "DS ngành SX", "KH mới", "CSKH / gặp KH", "Nợ quá hạn", "Thu hồi nợ", "Thái độ", "Điểm tuần", "Điểm trừ", "Tổng điểm", "Xếp loại", "Mức thưởng"], { head: true });
    [...data.sales].sort((a, b) => b.totalScore - a.totalScore).forEach((s, i) => {
      const r = row(ws, [i + 1, s.employeeName, s.scoreRevenue, s.scoreSX, s.scoreNewCustomers, s.scoreVisit, s.scoreDebtOverdue, s.scoreDebtCollection, s.scoreAttitude, s.scoreWeek, s.defectPenalty + s.carePenalty + s.profilePenalty, null, s.gradeLabel, s.bonusSuggestion]);
      r.getCell(12).value = { formula: `MAX(0,ROUND(SUM(C${r.number}:J${r.number})-K${r.number},1))`, result: s.totalScore };
    });
    ws.addRow([]);
    for (const a of data.admins) row(ws, ["", `${a.adminName} (Admin, thang riêng)`, "", "", "", "", "", "", "", "", "", a.kpi.total, a.kpi.label, trial ? "Tháng chạy thử" : ""], { bold: true });
    merged(ws, "Xếp loại: A từ 90 · B từ 80 · C từ 70 · D từ 60 · F dưới 60.", 14, small, "left");
    merged(ws, debtNote, 14, small, "left");
  }

  for (const s of data.sales) {
    const ws = sheet(wb, s.employeeName, [6, 44, 18, 18, 11, 11, 11, 28]);
    title(ws, `PHIẾU ĐÁNH GIÁ KPI – ${s.employeeName.toUpperCase()}`, 8);
    row(ws, ["STT", "Chỉ tiêu đánh giá", "Kế hoạch", "Thực hiện", "Tỷ lệ đạt", "Điểm tối đa", "Điểm đạt", "Ghi chú"], { head: true });
    const items: [string, unknown, unknown, unknown, number, number, string][] = [
      ["Doanh số tổng" + (s.revenueBonus ? ` (gồm thưởng vượt ${s.revenueBonus}đ)` : ""), s.targetRevenue, s.actualRevenue, ratio(s.actualRevenue, s.targetRevenue), s.weightRevenue, s.scoreRevenue, MONEY],
      ["Doanh số ngành Sản xuất" + (s.revenueSXBonus ? ` (gồm thưởng vượt ${s.revenueSXBonus}đ)` : ""), s.targetRevenueSX, s.actualRevenueSX, ratio(s.actualRevenueSX, s.targetRevenueSX), s.weightRevenueSX, s.scoreSX, MONEY],
      ["Khách hàng mới", s.targetNewCustomers ?? "—", s.actualNewCustomers ?? 0, ratio(s.actualNewCustomers ?? 0, s.targetNewCustomers), s.weightNewCustomers, s.scoreNewCustomers, "General"],
      ["CSKH / đi gặp khách hàng", s.visitTarget, s.approvedVisitCount, ratio(s.approvedVisitCount, s.visitTarget), s.weightVisit, s.scoreVisit, "General"],
      ["Tỷ lệ nợ quá hạn / tổng công nợ (*)", "< 15%", s.debtOverduePct == null ? "—" : s.debtOverduePct / 100, "", 10, s.scoreDebtOverdue, "0.0%"],
      ["Tỷ lệ thu hồi công nợ (*)", 1, s.debtCollectionRatePct == null ? "—" : s.debtCollectionRatePct / 100, "", 10, s.scoreDebtCollection, "0.0%"],
      ["Thái độ và kỷ luật", "0 vi phạm", `${s.violationCount} vi phạm`, "", 2, s.scoreAttitude, "General"],
      ["Điểm tuần (kế hoạch làm việc)", "4 tuần × 2đ", s.scoreWeek, "", 8, s.scoreWeek, "General"],
    ];
    let first = 0, last = 0;
    items.forEach(([label, plan, actual, rate, max, score, f], i) => {
      const r = row(ws, [i + 1, label, plan, actual, rate, max, score, ""], { fmt: { 3: f, 4: f, 5: "0.0%", 7: "0.0" } });
      first ||= r.number;
      last = r.number;
    });
    let lastMinus = last;
    for (const [label, v] of [["Trừ: biên bản hàng lỗi", s.defectPenalty], ["Trừ: ghi chăm sóc khống", s.carePenalty], ["Trừ: hồ sơ khách hàng thiếu", s.profilePenalty]] as const)
      lastMinus = row(ws, ["", label, "", "", "", "", v, ""]).number;
    const t = row(ws, ["", "TỔNG ĐIỂM", "", "", "", 100, null, ""], { bold: true, fmt: { 7: "0.0" } });
    t.getCell(7).value = { formula: `MAX(0,ROUND(SUM(G${first}:G${last})-SUM(G${last + 1}:G${lastMinus}),1))`, result: s.totalScore };
    for (const [label, v] of [["XẾP LOẠI", s.gradeLabel], ["MỨC THƯỞNG ĐỀ XUẤT", s.bonusSuggestion], ["NHẬN XÉT", data.notes[s.employeeId] ?? ""]]) {
      const r = row(ws, ["", label, v, "", "", "", "", ""], { bold: label !== "NHẬN XÉT" });
      ws.mergeCells(r.number, 3, r.number, 8);
      if (label === "NHẬN XÉT") r.height = 48;
    }
    ws.addRow([]);
    merged(ws, "(*) " + debtNote, 8, small, "left");
    sign(ws, [2, 4, 8]);
  }

  data.admins.forEach(({ adminId, adminName, kpi }, idx) => {
    const suf = data.admins.length > 1 ? ` ${idx + 1}` : "";
    const ad = sheet(wb, `Admin kinh doanh${suf}`, [6, 52, 62, 11, 10, 24]);
    title(ad, `PHIẾU ĐÁNH GIÁ KPI – ${adminName.toUpperCase()} (ADMIN KINH DOANH)${trial ? " – THÁNG CHẠY THỬ" : ""}`, 6);
    row(ad, ["STT", "Chỉ tiêu đánh giá", "Số liệu", "Điểm tối đa", "Điểm đạt", "Ghi chú"], { head: true });
    let first = 0, last = 0;
    kpi.items.forEach((it, i) => {
      const r = row(ad, [i + 1, it.label, it.detail, it.max, it.score, ""], { fmt: { 5: "0.0" } });
      first ||= r.number;
      last = r.number;
    });
    const t = row(ad, ["", "TỔNG ĐIỂM", "", 100, null, ""], { bold: true, fmt: { 5: "0.0" } });
    t.getCell(5).value = { formula: `ROUND(SUM(E${first}:E${last}),1)`, result: kpi.total };
    row(ad, ["", "XẾP LOẠI", kpi.label, "", "", ""], { bold: true });
    const note = row(ad, ["", "NHẬN XÉT", data.notes[adminId] ?? "", "", "", ""]);
    ad.mergeCells(note.number, 3, note.number, 6);
    note.height = 48;
    sign(ad, [2, 3, 6]);

    const wk = sheet(wb, `Admin - điểm tuần${suf}`, [24, 22, 22, 14, 22, 22, 11, 11]);
    title(wk, `ADMIN KINH DOANH – ĐIỂM TUẦN – ${period}`, 8);
    row(wk, ["Tuần", "Tiền về D+1 (25)", "Phiếu 2 ngày (20)", "Lỗi đơn (20)", "Giao đúng hạn (20)", "Khiếu nại 24h (15)", "Điểm /100", "Điểm tuần"], { head: true });
    const cell = (points: number, ok: number, total: number) => `${points}đ (${total ? `${ok}/${total}` : "không phát sinh"})`;
    for (const w of kpi.weeks)
      row(wk, [w.label, cell(w.payments.points, w.payments.onTime, w.payments.total), cell(w.slips.points, w.slips.onTime, w.slips.total), `${w.adminDefects.points}đ (${w.adminDefects.count} lỗi)`, `${w.deliveries.points}đ (${w.deliveries.pct ?? "—"}%)`, cell(w.complaints.points, w.complaints.ok, w.complaints.total), w.score, w.weekPoint]);

    const lt = sheet(wb, `Admin - giao trễ${suf}`, [6, 18, 18, 46, 14, 13, 12, 17, 16, 40]);
    title(lt, `DÒNG GIAO TRỄ – ${period}`, 10);
    row(lt, ["STT", "Số PO", "Mã hàng", "Tên hàng", "Mã khách", "Ngày yêu cầu", "Số lượng", "Giá trị PO", "Kết luận", "Lý do trễ"], { head: true });
    kpi.lateLines.filter((l) => l.verdict === "LATE" || l.verdict === "EXEMPT").forEach((l, i) => {
      const why = l.reason ? [DELAY_CATEGORIES[l.reason.category] ?? l.reason.category, l.reason.note, DELAY_STATUS[l.reason.status] ?? l.reason.status].filter(Boolean).join(" · ") : "";
      row(lt, [i + 1, l.poCode, l.itemCode, l.itemName, l.customerCode, vnDate(l.requestedDeliveryDate), Number(l.poQuantity), Number(l.poValue), l.verdict === "LATE" ? "Trễ" : "Trễ – được loại", why], { fmt: { 7: MONEY, 8: MONEY } });
    });

    if (kpi.corrections.length) {
      const cr = sheet(wb, `Admin - HĐ điều chỉnh${suf}`, [6, 16, 14, 50, 14, 18, 28]);
      title(cr, `HOÁ ĐƠN THAY THẾ / ĐIỀU CHỈNH – ${period}`, 7);
      row(cr, ["STT", "Số hoá đơn", "Ngày", "Khách hàng", "Loại", "Số tiền", "Nguyên nhân"], { head: true });
      kpi.corrections.forEach((c, i) =>
        row(cr, [i + 1, c.invoiceNumber, vnDate(c.invoiceDate), c.customerName, c.kind === "REPLACEMENT" ? "Thay thế" : "Điều chỉnh", Number(c.amount), c.cause ? CORRECTION_CAUSES[c.cause] ?? c.cause : "Chưa gán (tính lỗi Admin)"], { fmt: { 6: MONEY } })
      );
    }
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}
```

- [ ] **Step 4:** chạy test — Expected: 5 PASS.
- [ ] **Step 5: Commit** `feat: dung file Excel danh gia KPI`

---

### Task 4: API

**Files:**
- Create: `apps/web/src/app/api/kpi/export/route.ts`, `.../kpi/lock/route.ts`, `.../kpi/notes/route.ts`, `.../kpi/lock/route.test.ts`, `.../kpi/export/route.test.ts`
- Create: `apps/web/src/lib/kpi-api.ts`
- Modify: `api/kpi/report/route.ts`, `api/kpi-admin/route.ts`, `api/kpi/entries/route.ts`, `api/kpi-admin/manual/route.ts`, `api/kpi-admin/ratings/route.ts`

**Interfaces:**
- Produces:
  - `GET /api/kpi/export?year&month` → file xlsx.
  - `GET /api/kpi/lock?year&month` → `{ lock: LockInfo | null, warnings: string[], people: { userId, name, note }[] }` (warnings, people rỗng nếu không phải FULL).
  - `POST /api/kpi/lock` body `{year, month}` → 201. `DELETE /api/kpi/lock` body `{year, month, reason}` → 200.
  - `PUT /api/kpi/notes` body `{year, month, userId, note}` → 200.

- [ ] **Step 1: Test thất bại**

`export/route.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ auth: vi.fn(), get: vi.fn(), build: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: h.auth }));
vi.mock("@/lib/kpi-snapshot", () => ({ getKpiForMonth: h.get, KpiLockError: class extends Error {} }));
vi.mock("@/lib/kpi-export", () => ({ buildKpiWorkbook: h.build, kpiFileName: () => "f.xlsx" }));

import { GET } from "./route";

const get = (qs = "year=2026&month=11") => GET(new NextRequest(`http://localhost/api/kpi/export?${qs}`));
const user = (id: string, role: string, accessLevel?: string) => h.auth.mockResolvedValue({ user: { id, role, accessLevel } });

beforeEach(() => {
  vi.clearAllMocks();
  h.get.mockResolvedValue({ lock: null, data: { sales: [{ employeeId: "s1" }], admins: [{ adminId: "a1" }] } });
  h.build.mockResolvedValue(Buffer.alloc(4));
});

describe("GET /api/kpi/export", () => {
  it.each([
    ["q", "ADMIN", "FULL", { kind: "all" }],
    ["v", "ADMIN", "VIEWER", { kind: "all" }],
    ["a1", "ADMIN", "OPERATOR", { kind: "admin", adminId: "a1" }],
    ["s1", "SALES", undefined, { kind: "sales", employeeId: "s1" }],
  ])("phạm vi của %s %s %s", async (id, role, level, scope) => {
    user(id, role, level);
    expect((await get()).status).toBe(200);
    expect(h.build.mock.calls[0][0].scope).toEqual(scope);
  });

  it("không có phiếu -> 404", async () => {
    user("s9", "SALES");
    expect((await get()).status).toBe(404);
  });

  it("tháng sai -> 400; chưa đăng nhập -> 401", async () => {
    user("q", "ADMIN", "FULL");
    expect((await get("year=2026&month=13")).status).toBe(400);
    h.auth.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
  });
});
```

`lock/route.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ auth: vi.fn(), lock: vi.fn(), reopen: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: h.auth }));
vi.mock("@hoanggia/db", () => ({ prisma: {} }));
vi.mock("@/lib/kpi-snapshot", () => {
  class KpiLockError extends Error { constructor(m: string, public status: number) { super(m); } }
  return { KpiLockError, lockMonth: h.lock, reopenMonth: h.reopen, getKpiForMonth: vi.fn(), collectWarnings: vi.fn() };
});

import { POST, DELETE } from "./route";
import { KpiLockError } from "@/lib/kpi-snapshot";

const req = (method: string, body: object) => new NextRequest("http://localhost/api/kpi/lock", { method, body: JSON.stringify(body) });
const as = (accessLevel: string) => h.auth.mockResolvedValue({ user: { id: "u", role: "ADMIN", accessLevel } });

beforeEach(() => vi.clearAllMocks());

describe("/api/kpi/lock", () => {
  it("OPERATOR không được chốt", async () => {
    as("OPERATOR");
    expect((await POST(req("POST", { year: 2026, month: 10 }))).status).toBe(403);
    expect(h.lock).not.toHaveBeenCalled();
  });
  it("FULL chốt được; lỗi chốt giữ mã", async () => {
    as("FULL");
    expect((await POST(req("POST", { year: 2026, month: 10 }))).status).toBe(201);
    h.lock.mockRejectedValue(new KpiLockError("đã chốt", 409));
    expect((await POST(req("POST", { year: 2026, month: 10 }))).status).toBe(409);
  });
  it("mở chốt thiếu lý do -> 400", async () => {
    as("FULL");
    expect((await DELETE(req("DELETE", { year: 2026, month: 10, reason: " " }))).status).toBe(400);
    expect(h.reopen).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2:** `npx vitest run src/app/api/kpi` — Expected: FAIL, thiếu route.

- [ ] **Step 3: `lib/kpi-api.ts`**

```ts
import { NextResponse } from "next/server";
import { z } from "zod";
import { ForbiddenError, UnauthorizedError } from "./rbac";
import { KpiLockError } from "./kpi-snapshot";

export const monthSchema = z.object({ year: z.coerce.number().int().min(2026).max(2100), month: z.coerce.number().int().min(1).max(12) });

export function kpiError(err: unknown, tag: string, fallback: string) {
  const status = err instanceof UnauthorizedError ? 401 : err instanceof ForbiddenError ? 403 : err instanceof KpiLockError ? err.status : 500;
  if (status === 500) console.error(tag, err);
  return NextResponse.json({ error: status === 500 ? fallback : (err as Error).message }, { status });
}
```

- [ ] **Step 4: Ba route mới**

`kpi/export/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/rbac";
import { getKpiForMonth } from "@/lib/kpi-snapshot";
import { buildKpiWorkbook, kpiFileName, type Scope } from "@/lib/kpi-export";
import { kpiError, monthSchema } from "@/lib/kpi-api";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const p = monthSchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!p.success) return NextResponse.json({ error: "Tháng không hợp lệ" }, { status: 400 });
    const { year, month } = p.data;
    const { id, role } = session.user;
    const scope: Scope =
      role !== "ADMIN" ? { kind: "sales", employeeId: id }
      : session.user.accessLevel === "OPERATOR" ? { kind: "admin", adminId: id }
      : { kind: "all" };
    const { data, lock } = await getKpiForMonth(year, month);
    const missing =
      (scope.kind === "sales" && !data.sales.some((s) => s.employeeId === id)) ||
      (scope.kind === "admin" && !data.admins.some((a) => a.adminId === id));
    if (missing) return NextResponse.json({ error: "Không có phiếu KPI của bạn trong tháng này" }, { status: 404 });
    const buffer = await buildKpiWorkbook({ year, month, data, scope, lock });
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${kpiFileName(year, month, !!lock)}"`,
      },
    });
  } catch (err) {
    return kpiError(err, "kpi export GET error", "Không xuất được file KPI");
  }
}
```

`kpi/lock/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@hoanggia/db";
import { isSystemAdmin, requireSession, requireSystemAdmin } from "@/lib/rbac";
import { collectWarnings, getActiveSnapshot, getKpiForMonth, lockMonth, reopenMonth } from "@/lib/kpi-snapshot";
import { kpiError, monthSchema } from "@/lib/kpi-api";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const p = monthSchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!p.success) return NextResponse.json({ error: "Tháng không hợp lệ" }, { status: 400 });
    const { year, month } = p.data;
    if (!isSystemAdmin(session)) {
      const snap = await getActiveSnapshot(year, month);
      return NextResponse.json({ lock: snap?.lock ?? null, warnings: [], people: [] });
    }
    const [{ data, lock }, salesCount] = await Promise.all([getKpiForMonth(year, month), prisma.user.count({ where: { role: "SALES", active: true } })]);
    const people = [
      ...data.sales.map((s) => ({ userId: s.employeeId, name: s.employeeName })),
      ...data.admins.map((a) => ({ userId: a.adminId, name: a.adminName })),
    ].map((x) => ({ ...x, note: data.notes[x.userId] ?? "" }));
    return NextResponse.json({ lock, warnings: lock ? [] : collectWarnings(data, salesCount), people });
  } catch (err) {
    return kpiError(err, "kpi lock GET error", "Không tải được trạng thái chốt");
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSystemAdmin();
    const p = monthSchema.safeParse(await req.json().catch(() => null));
    if (!p.success) return NextResponse.json({ error: "Tháng không hợp lệ" }, { status: 400 });
    await lockMonth(p.data.year, p.data.month, session.user.id);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    return kpiError(err, "kpi lock POST error", "Không chốt được KPI");
  }
}

const reopenSchema = monthSchema.extend({ reason: z.string().trim().min(3, "Ghi lý do mở chốt").max(500) });

export async function DELETE(req: NextRequest) {
  try {
    const session = await requireSystemAdmin();
    const p = reopenSchema.safeParse(await req.json().catch(() => null));
    if (!p.success) return NextResponse.json({ error: p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" }, { status: 400 });
    await reopenMonth(p.data.year, p.data.month, session.user.id, p.data.reason);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return kpiError(err, "kpi lock DELETE error", "Không mở chốt được");
  }
}
```

Test lock mock `getKpiForMonth`, `collectWarnings`; thêm `getActiveSnapshot: vi.fn()` vào mock.

`kpi/notes/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@hoanggia/db";
import { requireSystemAdmin } from "@/lib/rbac";
import { assertMonthOpen } from "@/lib/kpi-snapshot";
import { kpiError, monthSchema } from "@/lib/kpi-api";

export const dynamic = "force-dynamic";

const schema = monthSchema.extend({ userId: z.string().min(1), note: z.string().trim().max(2000) });

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSystemAdmin();
    const p = schema.safeParse(await req.json().catch(() => null));
    if (!p.success) return NextResponse.json({ error: "Dữ liệu không hợp lệ" }, { status: 400 });
    const { year, month, userId, note } = p.data;
    await assertMonthOpen(year, month);
    await prisma.kpiReviewNote.upsert({
      where: { year_month_userId: { year, month, userId } },
      create: { year, month, userId, note, updatedById: session.user.id },
      update: { note, updatedById: session.user.id },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return kpiError(err, "kpi notes PUT error", "Không lưu được nhận xét");
  }
}
```

- [ ] **Step 5: Đọc bản chốt ở hai route xem**

`kpi/report/route.ts`, thay lời gọi `getKpiMonthlyReport`:

```ts
const onlyId = session.user.role === "ADMIN" ? undefined : session.user.id;
const snap = await getActiveSnapshot(year, month);
const rows = snap
  ? snap.data.sales.filter((r) => !onlyId || r.employeeId === onlyId)
  : await getKpiMonthlyReport(year, month, onlyId);
return NextResponse.json({ rows });
```

`kpi-admin/route.ts`, chèn sau khi tính `year, m`, trước truy vấn `admins`:

```ts
const snap = await getActiveSnapshot(year, m);
if (snap) {
  const admins = snap.data.admins.map((a) => ({ id: a.adminId, name: a.adminName }));
  if (admins.length === 0) return NextResponse.json({ admins, kpi: null });
  const adminId = searchParams.get("adminId") ?? (admins.some((a) => a.id === session.user.id) ? session.user.id : admins[0].id);
  const found = snap.data.admins.find((a) => a.adminId === adminId);
  if (!found) return NextResponse.json({ error: "Không phải tài khoản Admin kinh doanh" }, { status: 400 });
  return NextResponse.json({ admins, adminId, kpi: found.kpi });
}
```

- [ ] **Step 6: Khoá ghi**

Ở mỗi route, sau khi parse thành công và trước lệnh ghi:
- `kpi/entries` POST: `await assertMonthOpen(year, month);`
- `kpi-admin/manual` PUT: `await assertMonthOpen(year, month);`
- `kpi-admin/ratings` POST: `await assertMonthOpen(year, month);`
- `kpi-admin/ratings` DELETE: `await assertMonthOpen(year, month);` ngay sau dòng tách `year, month`.

Trong khối `catch` của cả bốn chỗ, thêm trước dòng `console.error`:

```ts
if (err instanceof KpiLockError) return NextResponse.json({ error: err.message }, { status: err.status });
```

Import: `import { assertMonthOpen, KpiLockError } from "@/lib/kpi-snapshot";`

Test route cũ của `kpi-admin/ratings` mock prisma: thêm `vi.mock("@/lib/kpi-snapshot", () => ({ assertMonthOpen: vi.fn(), KpiLockError: class extends Error {} }))`. Thêm một test: `assertMonthOpen` ném `KpiLockError` status 409 thì POST trả 409 và không gọi upsert.

- [ ] **Step 7:** `npx vitest run src/app/api/kpi src/app/api/kpi-admin` — Expected: tất cả PASS.
- [ ] **Step 8: Commit** `feat: API chot va xuat KPI thang`

---

### Task 5: Giao diện

**Files:**
- Create: `apps/web/src/components/kpi/KpiLockBar.tsx`
- Modify: `components/kpi/KpiOverview.tsx` (dưới hai ô chọn tháng/năm), `app/(dashboard)/kpi/page.tsx`, `components/kpi-admin/KpiAdminPage.tsx` (`KpiAdminPage`, dưới ô chọn tháng)

**Interfaces:** Consumes API Task 4. Produces `<KpiLockBar year={number} month={number} isSystem={boolean} />`.

- [ ] **Step 1: Component**

```tsx
"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

type Status = { lock: { version: number; lockedAt: string; lockedByName: string } | null; warnings: string[]; people: { userId: string; name: string; note: string }[] };
const btn = "text-xs font-medium rounded-xl border border-white/10 bg-card text-ink py-2 px-3 hover:bg-white/5 disabled:opacity-50";
const field = "w-full text-xs bg-card text-ink rounded-xl border border-white/10 py-2 px-3";

export function KpiLockBar({ year, month, isSystem }: { year: number; month: number; isSystem: boolean }) {
  const qc = useQueryClient();
  const [panel, setPanel] = useState<"lock" | "reopen" | "notes" | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { data } = useQuery({
    queryKey: ["kpi-lock", year, month],
    queryFn: async () => {
      const res = await fetch(`/api/kpi/lock?year=${year}&month=${month}`);
      if (!res.ok) throw new Error("Không tải được trạng thái chốt");
      return res.json() as Promise<Status>;
    },
  });

  async function send(method: string, url: string, body: object) {
    setBusy(true);
    setError("");
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
    if (!res.ok) {
      setError((await res.json().catch(() => null))?.error ?? "Không thực hiện được");
      return;
    }
    if (url === "/api/kpi/lock") setPanel(null);
    for (const key of ["kpi-lock", "kpi-report", "kpi-admin"]) await qc.invalidateQueries({ queryKey: [key] });
  }

  const lock = data?.lock;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-xs ${lock ? "text-emerald-400" : "text-amber-300"}`}>
          {lock ? `Đã chốt ngày ${new Date(lock.lockedAt).toLocaleDateString("vi-VN")} bởi ${lock.lockedByName}` : "Tạm tính (chưa chốt)"}
        </span>
        <a className={btn} href={`/api/kpi/export?year=${year}&month=${month}`}>Xuất Excel</a>
        {isSystem && data && !lock && <button className={btn} onClick={() => setPanel("notes")}>Nhận xét</button>}
        {isSystem && data && !lock && <button className={btn} onClick={() => setPanel("lock")}>Chốt KPI tháng</button>}
        {isSystem && lock && <button className={btn} onClick={() => setPanel("reopen")}>Mở chốt</button>}
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      {panel === "lock" && data && (
        <div className="glass-card border border-white/10 p-3 space-y-2 text-xs text-ink">
          <p>Điểm công nợ lấy theo công nợ tại lúc chốt.</p>
          {data.warnings.length > 0 && <ul className="list-disc pl-5 text-amber-300">{data.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          <button className={btn} disabled={busy} onClick={() => send("POST", "/api/kpi/lock", { year, month })}>Xác nhận chốt tháng {month}/{year}</button>
          <button className={btn} onClick={() => setPanel(null)}>Huỷ</button>
        </div>
      )}
      {panel === "reopen" && (
        <div className="glass-card border border-white/10 p-3 space-y-2">
          <input className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do mở chốt" />
          <button className={btn} disabled={busy || reason.trim().length < 3} onClick={() => send("DELETE", "/api/kpi/lock", { year, month, reason })}>Xác nhận mở chốt</button>
          <button className={btn} onClick={() => setPanel(null)}>Huỷ</button>
        </div>
      )}
      {panel === "notes" && data && !lock && (
        <div className="glass-card border border-white/10 p-3 space-y-2">
          {data.people.map((p) => (
            <label key={`${year}-${month}-${p.userId}`} className="block text-xs text-ink">
              {p.name}
              <textarea className={field} rows={2} defaultValue={p.note} onBlur={(e) => e.target.value !== p.note && send("PUT", "/api/kpi/notes", { year, month, userId: p.userId, note: e.target.value })} />
            </label>
          ))}
          <p className="text-xs text-muted2">Nhận xét tự lưu khi rời ô.</p>
          <button className={btn} onClick={() => setPanel(null)}>Đóng</button>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Gắn vào hai trang**

`kpi/page.tsx`: import `isSystemAdmin` từ `@/lib/rbac`; truyền `<KpiOverview isAdmin={isAdmin} isSystem={isSystemAdmin(session)} />`.

`KpiOverview.tsx`: đổi chữ ký thành `({ isAdmin, isSystem }: { isAdmin: boolean; isSystem: boolean })`; ngay sau thẻ `div` chứa hai ô chọn, thêm `<KpiLockBar key={`${year}-${month}`} year={year} month={month} isSystem={isSystem} />`.

`KpiAdminPage.tsx`: ngay sau `div` chứa ô chọn tháng, thêm:

```tsx
{isAdmin && <KpiLockBar key={month} year={Number(month.slice(0, 4))} month={Number(month.slice(5, 7))} isSystem={isSystem} />}
```

Import ở cả hai: `import { KpiLockBar } from "@/components/kpi/KpiLockBar";`

- [ ] **Step 3: Kiểm**

Run: `npx tsc --noEmit -p tsconfig.json`, rồi `npm run test`, rồi `npm run build`. Expected: không lỗi.

- [ ] **Step 4: Xem trên trình duyệt (DB local, dữ liệu thử)**

Chạy dev server bằng `preview_start`. Đăng nhập tài khoản seed. Ở `/kpi` chọn một tháng đã qua: xuất file tạm tính, ghi nhận xét, chốt, thấy nhãn "Đã chốt", sửa chỉ tiêu bị báo 409, xuất file đã chốt, mở chốt. Mở `/kpi-admin` kiểm cùng trạng thái. Đăng nhập NVKD: file chỉ có phiếu của mình.

- [ ] **Step 5: Commit** `feat: nut chot va xuat KPI tren trang KPI`

---

## Self-review

- Spec mục 3: Task 1. Mục 4, 5: Task 2, 4, 5. Mục 6: Task 3. Mục 7: `kpiError` và các route Task 4. Mục 8: test Task 2–4, kiểm Task 5. Mục 9: không deploy trong kế hoạch này.
- Spec mục 5 "nhãn trạng thái, nút chỉ hiện với quản trị hệ thống": `KpiLockBar`.
- Nút sửa chỉ tiêu vẫn hiện khi đã chốt; server trả 409 kèm thông báo. Chấp nhận để giữ thay đổi giao diện nhỏ.
