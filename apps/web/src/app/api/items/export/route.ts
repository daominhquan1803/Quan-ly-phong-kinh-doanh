import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireSession, UnauthorizedError } from "@/lib/rbac";
import { loadItems } from "@/lib/items";
import { itemMatches } from "@/lib/item-match";
import { slugForFileName } from "@/lib/shipment-slip-search";
import { embedLogo, addCompanyHeaderLines, NAVY, HEADER_FILL, THIN_BOX } from "@/lib/excel-brand";

export const dynamic = "force-dynamic";

const NUM_FMT = "#,##0.##";

/** Xuất Excel danh sách hàng + tồn kho, theo đúng 2 ô lọc của trang Hàng hóa (mã/tên hàng, khách). */
export async function GET(req: NextRequest) {
  try {
    await requireSession();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim().slice(0, 100) ?? "";
    const customer = searchParams.get("customer")?.trim().slice(0, 200) ?? "";
    const items = (await loadItems(customer)).filter((it) => itemMatches(it, q));

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Hàng hóa - tồn kho", { views: [{ showGridLines: false }] });
    const COLS = [
      { header: "STT", width: 6 },
      { header: "Mã hàng", width: 18 },
      { header: "Tên hàng", width: 50 },
      { header: "Khách hàng", width: 44 },
      { header: customer ? "SL khách đã đặt" : "Tổng SL đã đặt", width: 16 },
      { header: "Tổng giá trị (đ)", width: 18 },
      { header: "Tồn kho (toàn công ty)", width: 16 },
      { header: "Đơn gần nhất", width: 14 },
    ];
    sheet.columns = COLS.map((c) => ({ width: c.width }));
    await embedLogo(workbook, sheet);
    let r = addCompanyHeaderLines(sheet, 1, 3, 5) + 1;
    const filters = [customer && `Khách: "${customer}"`, q && `Hàng: "${q}"`].filter(Boolean).join(" — ");
    const titles: [string, Partial<ExcelJS.Font>][] = [
      ["DANH SÁCH HÀNG HÓA VÀ TỒN KHO", { bold: true, size: 16, color: { argb: NAVY } }],
      [`${filters || "Tất cả khách hàng"} — ${items.length} mã hàng`, { italic: true, color: { argb: "FF6B7280" } }],
    ];
    for (const [text, font] of titles) {
      sheet.mergeCells(r, 1, r, COLS.length);
      const cell = sheet.getCell(r, 1);
      cell.value = text;
      cell.font = font;
      cell.alignment = { horizontal: "center" };
      r++;
    }
    const headerRow = r + 1;
    COLS.forEach((c, i) => {
      const cell = sheet.getCell(headerRow, i + 1);
      cell.value = c.header;
      cell.font = { bold: true, color: { argb: NAVY } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = THIN_BOX;
    });
    sheet.getRow(headerRow).height = 30;

    items.forEach((it, i) => {
      const values = [
        i + 1,
        it.itemCode ?? "",
        it.itemName,
        it.customers.join("; "),
        it.totalQuantity,
        it.totalValue,
        it.inventoryQty,
        // Ngày lưu là 0h giờ VN quy ra UTC — cộng 7h để Excel (đọc theo UTC) hiện đúng ngày.
        it.lastOrderDate ? new Date(it.lastOrderDate.getTime() + 7 * 3600_000) : null,
      ];
      values.forEach((v, c) => {
        const cell = sheet.getCell(headerRow + 1 + i, c + 1);
        cell.value = v;
        cell.border = THIN_BOX;
        cell.alignment = { vertical: "top", wrapText: c === 2 || c === 3 };
        if (c >= 4 && c <= 6) cell.numFmt = NUM_FMT;
        if (c === 7) cell.numFmt = "dd/mm/yyyy";
      });
    });
    if (items.length > 0) {
      sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow + items.length, column: COLS.length } };
    }
    sheet.views = [{ showGridLines: false, state: "frozen", ySplit: headerRow, xSplit: 0 }];
    sheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `${headerRow}:${headerRow}` };

    const buffer = await workbook.xlsx.writeBuffer();
    const slug = customer ? slugForFileName(customer) : "";
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const fileName = `Hang-hoa-ton-kho${slug ? `_${slug}` : ""}_${today}.xlsx`;
    return new NextResponse(buffer as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(fileName)}"`,
      },
    });
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: err.message }, { status: 401 });
    console.error("items export GET error", err);
    return NextResponse.json({ error: "Không xuất được file danh sách hàng hóa" }, { status: 500 });
  }
}
