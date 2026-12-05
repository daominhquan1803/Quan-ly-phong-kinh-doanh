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
