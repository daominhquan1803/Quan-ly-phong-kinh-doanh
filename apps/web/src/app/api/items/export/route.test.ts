import { describe, it, expect, vi, beforeEach } from "vitest";
import ExcelJS from "exceljs";
import { NextRequest } from "next/server";

const queryRaw = vi.fn();
vi.mock("@hoanggia/db", () => ({
  prisma: { $queryRaw: (q: unknown) => queryRaw(q) },
  Prisma: {
    sql: (s: TemplateStringsArray, ...v: unknown[]) => ({ s, v }),
    join: (v: unknown[]) => v,
    empty: null,
  },
}));
vi.mock("@/lib/rbac", () => ({ requireSession: vi.fn(), UnauthorizedError: class extends Error {} }));

import { GET } from "./route";
import { GET as listItems } from "../route";

const row = (code: string, name: string, customers: string[]) => ({
  itemKey: code,
  itemCode: code,
  itemName: name,
  customers,
  totalQuantity: "10",
  totalValue: "5000",
  lineCount: 1,
  lastOrderDate: new Date("2026-12-04T17:00:00Z"),
  inventoryQty: "7",
});

async function codes(url: string) {
  const res = await GET(new NextRequest(url));
  expect(res.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  const found: string[] = [];
  wb.worksheets[0]!.eachRow((r) => {
    if (typeof r.getCell(1).value === "number") found.push(String(r.getCell(2).value));
  });
  return found;
}

describe("GET /api/items/export", () => {
  beforeEach(() => queryRaw.mockReset());

  it("xuất toàn bộ, lọc theo mã/tên hàng", async () => {
    queryRaw.mockResolvedValue([row("A1", "Băng dính", ["X"]), row("B2", "Màng PE", ["Y"])]);
    expect(await codes("http://x/api/items/export")).toEqual(["A1", "B2"]);
    expect(await codes("http://x/api/items/export?q=mang")).toEqual(["B2"]);
  });

  it("theo khách: tính lại số liệu chỉ trên các tên khách khớp", async () => {
    queryRaw
      .mockResolvedValueOnce([{ customerName: "CÔNG TY TÂN MAI" }, { customerName: "CÔNG TY KHÁC" }])
      .mockResolvedValueOnce([row("A1", "Nhãn", ["CÔNG TY TÂN MAI"])]);
    expect(await codes("http://x/api/items/export?customer=tan%20mai")).toEqual(["A1"]);
    expect(JSON.stringify(queryRaw.mock.calls[1]![0])).toContain("CÔNG TY TÂN MAI");
    expect(JSON.stringify(queryRaw.mock.calls[1]![0])).not.toContain("CÔNG TY KHÁC");
  });

  it("API danh sách (màn hình) cũng tính riêng theo khách như file Excel", async () => {
    queryRaw
      .mockResolvedValueOnce([{ customerName: "CÔNG TY TÂN MAI" }, { customerName: "CÔNG TY KHÁC" }])
      .mockResolvedValueOnce([row("A1", "Nhãn", ["CÔNG TY TÂN MAI"])]);
    const res = await listItems(new NextRequest("http://x/api/items?customer=tan%20mai"));
    expect((await res.json()).items).toHaveLength(1);
    expect(JSON.stringify(queryRaw.mock.calls[1]![0])).not.toContain("CÔNG TY KHÁC");
  });

  it("khách không khớp: file rỗng, không truy vấn tổng hợp", async () => {
    queryRaw.mockResolvedValueOnce([{ customerName: "CÔNG TY KHÁC" }]);
    expect(await codes("http://x/api/items/export?customer=zzz")).toEqual([]);
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });
});
