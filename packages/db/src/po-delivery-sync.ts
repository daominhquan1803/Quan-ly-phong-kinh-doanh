import { prisma } from "./index";

export const PO_CLOSED_STATUS = "kết thúc";
export function normPoStatus(s: string | null | undefined): string {
  return (s ?? "").trim().toLowerCase();
}

/**
 * Hạn giao hiệu lực của 1 dòng PO: nếu admin đã nhập lý do "Khách đổi lịch" kèm ngày khách hẹn mới và Trưởng phòng ĐÃ DUYỆT thì
 * lấy ngày mới, ngược lại giữ hạn gốc trên AMIS. Lý do khác (sản xuất, kế hoạch, vận chuyển, admin...) KHÔNG đổi hạn — vẫn tính trễ.
 */
export interface StockFields {
  isStock?: boolean | null;
  stockNextDate?: Date | null;
  stockNextQty?: unknown;
  stockNextBaseQty?: unknown;
  totalDeliveredQty?: unknown;
}

export const STOCK_SELECT = {
  isStock: true,
  stockNextDate: true,
  stockNextQty: true,
  stockNextBaseQty: true,
  totalDeliveredQty: true,
} as const;

export function effectiveDeadline(
  requested: Date | null,
  reason: { category: string; status: string; newDeliveryDate: Date | null } | null | undefined,
  stock?: StockFields
): Date | null {
  // Đơn tồn: chỉ có hạn khi khách đã hẹn một đợt và đợt đó chưa giao đủ.
  // ponytail: đợt đã giao đủ thì bỏ khỏi tỷ lệ đúng hạn, không chấm đúng/trễ cho từng đợt cũ.
  if (stock?.isStock) {
    const got = Number(stock.totalDeliveredQty ?? 0) - Number(stock.stockNextBaseQty ?? 0);
    return stock.stockNextDate && got < Number(stock.stockNextQty ?? 0) ? stock.stockNextDate : null;
  }
  if (reason&& reason.status === "APPROVED" && reason.category === "KHACH_DOI_LICH" && reason.newDeliveryDate) {
    return reason.newDeliveryDate;
  }
  return requested;
}

export interface PoAggregate {
  poCode: string;
  salesEmployeeId: string | null;
  salesEmployeeName: string;
  customerCode: string | null;
  isOpen: boolean;
  earliestOpenDeadline: Date | null;
  latestDeadlineAll: Date | null;
  latestDeliveryDate: Date | null; // đợt giao gần nhất của cả PO — dùng tính tỷ lệ đúng hạn
  remainingValue: number;
  poValue: number;
  manuallyClosedAt: Date | null;
  manuallyClosedByName: string | null;
  manualCloseReason: string | null;
}

/**
 * Gộp PoTrackingLine theo Số PO thành danh sách PO — dùng CHUNG cho trang Tiến độ giao hàng
 * và widget "Đơn hàng quá hạn" ở Tổng quan, đảm bảo 2 nơi này LUÔN khớp số liệu tuyệt đối (chỉ
 * 1 cách tính isOpen/remainingValue duy nhất, không lặp lại logic ở 2 nơi dễ lệch số theo thời
 * gian). "PO" = gộp mọi dòng hàng cùng Số PO; 1 PO ĐANG MỞ nếu còn ít nhất 1 dòng hàng chưa
 * "Kết thúc"; hạn giao của PO lấy hạn SỚM NHẤT trong các dòng còn mở. `lineWhere` giới hạn
 * phạm vi (vd salesEmployeeId cụ thể) — truyền {} lấy toàn bộ theo quyền gọi (áp scope ở phía
 * gọi hàm này).
 */
export async function getPoAggregates(
  lineWhere: Record<string, unknown> = {},
  // Dòng còn mở trả true thì hạn giao của nó KHÔNG dùng để xét trễ / sắp đến hạn (giá trị chưa giao vẫn tính).
  ignoreDeadline?: (line: { poCode: string; itemCode: string | null; poDate: Date | null }) => boolean
): Promise<PoAggregate[]> {
  const lines = await prisma.poTrackingLine.findMany({
    where: { salesEmployeeId: { not: null }, ...lineWhere },
    select: {
      poCode: true,
      itemCode: true,
      poDate: true,
      salesEmployeeId: true,
      salesEmployee: { select: { id: true, name: true } },
      customerCode: true,
      requestedDeliveryDate: true,
      delayReason: { select: { category: true, status: true, newDeliveryDate: true } },
      ...STOCK_SELECT,
      statusRaw: true,
      remainingValue: true,
      poValue: true,
      manuallyClosedAt: true,
      manualCloseReason: true,
      manuallyClosedByUser: { select: { name: true } },
      deliveryEvents: { select: { eventDate: true }, orderBy: { eventDate: "desc" }, take: 1 },
    },
  });

  const poMap = new Map<string, PoAggregate>();
  for (const l of lines) {
    let agg = poMap.get(l.poCode);
    if (!agg) {
      agg = {
        poCode: l.poCode,
        salesEmployeeId: l.salesEmployeeId,
        salesEmployeeName: l.salesEmployee?.name ?? "—",
        customerCode: l.customerCode,
        isOpen: false,
        earliestOpenDeadline: null,
        latestDeadlineAll: null,
        latestDeliveryDate: null,
        remainingValue: 0,
        poValue: 0,
        manuallyClosedAt: null,
        manuallyClosedByName: null,
        manualCloseReason: null,
      };
      poMap.set(l.poCode, agg);
    }
    if (l.manuallyClosedAt && (!agg.manuallyClosedAt || l.manuallyClosedAt > agg.manuallyClosedAt)) {
      agg.manuallyClosedAt = l.manuallyClosedAt;
      agg.manuallyClosedByName = l.manuallyClosedByUser?.name ?? null;
      agg.manualCloseReason = l.manualCloseReason;
    }

    const deadline = effectiveDeadline(l.requestedDeliveryDate, l.delayReason, l);
    const isLineOpen = normPoStatus(l.statusRaw) !== PO_CLOSED_STATUS;
    if (isLineOpen) {
      agg.isOpen = true;
      if (!ignoreDeadline?.(l) && deadline && (!agg.earliestOpenDeadline || deadline < agg.earliestOpenDeadline)) {
        agg.earliestOpenDeadline = deadline;
      }
      // Kẹp về 0 ở mức từng dòng — 1 số dòng "Kết thúc" có G.Trị còn lại âm trong file gốc (đã
      // giao vượt giá trị PO, do điều chỉnh/nhập bù), cộng thẳng sẽ kéo tổng cả PO xuống âm dù
      // các dòng khác vẫn còn nợ thật. Chỉ cộng dòng CÒN MỞ — dòng đã "Kết thúc" nghĩa là không
      // cần giao tiếp dù chưa giao đủ số lượng, nên không tính vào "còn lại chưa giao".
      agg.remainingValue += Math.max(0, Number(l.remainingValue ?? 0));
    }
    if (deadline && (!agg.latestDeadlineAll || deadline > agg.latestDeadlineAll)) {
      agg.latestDeadlineAll = deadline;
    }
    const lastEvent = l.deliveryEvents[0]?.eventDate ?? null;
    if (lastEvent && (!agg.latestDeliveryDate || lastEvent > agg.latestDeliveryDate)) {
      agg.latestDeliveryDate = lastEvent;
    }
    agg.poValue += Number(l.poValue ?? 0);
  }

  return Array.from(poMap.values());
}

/** Bỏ dấu tiếng Việt + hạ chữ thường — dùng để so khớp ghi chú tự do trong cột "Nội Dung"
 * không phân biệt cách gõ dấu (vd "huỷ" và "hủy" đều về "huy"). */
function stripDiacriticsVN(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

/**
 * true nếu cột "Nội Dung" (ghi chú tự do, khác cột "Trạng thái") của dòng PO có nhắc đến
 * huỷ/kết thúc — dấu hiệu PO không cần giao tiếp dù cột "Trạng thái" trong file chưa kịp cập
 * nhật (theo anh Quân xác nhận: nội dung ghi huỷ/kết thúc thì cũng coi như xong). So khớp theo
 * TỪNG TỪ sau khi bỏ dấu (không phải chuỗi con), để tránh khớp nhầm các từ tình cờ chứa "huy"/
 * "ket"/"thuc" khi ghép cùng chữ khác.
 */
export function contentIndicatesNoLongerNeeded(content: string | null | undefined): boolean {
  if (!content) return false;
  const tokens = stripDiacriticsVN(content).split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.includes("huy")) return true;
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i] === "ket" && tokens[i + 1] === "thuc") return true;
  }
  return false;
}

export interface SlipAgg {
  qty: number;
  value: number;
}

/** Tổng SL/giá trị các đợt giao do Phiếu đi hàng sinh ra (sourceShipmentSlipId khác null) của
 * TỪNG dòng PO — 1 query duy nhất, dùng cho việc nhập hàng loạt file PO tracking (23K+ dòng)
 * để tránh N+1 query khi tính lại từng dòng.
 *
 * `sinceEventDate` (tuỳ chọn): chỉ tính các đợt giao có eventDate >= mốc này. Dùng khi NHẬP LẠI
 * file PO tracking (đè "nền") — nền mới coi như đã bao gồm mọi đợt giao Phiếu đi hàng TRƯỚC thời
 * điểm nhập lại (vì file Excel PO tracking là dữ liệu gốc/master, luôn được cập nhật đầy đủ hơn
 * Phiếu đi hàng theo xác nhận của anh Quân) — không cộng lại các đợt đó lần nữa, tránh đếm trùng
 * doanh số (bug thật đã xảy ra 17/09/2026, xem scripts/repair-redundant-slip-events.ts).
 */
/**
 * Mốc "nền đã bao gồm": file PO tracking nhập ở thời điểm `batchCreatedAt` chứa các đợt giao đến HẾT NGÀY
 * HÔM TRƯỚC ngày nhập (file 16/09 nhập lúc 14h48 ngày 17/09) — nên mốc là 00:00 giờ VN của NGÀY NHẬP: Phiếu
 * đi hàng ngày 17/09 trở đi vẫn được tính, từ 16/09 trở về trước bị nền hấp thụ. (Trước 21/09/2026 mốc là
 * đúng thời điểm nhập nên phiếu ngày 17/09 — lưu ở 00:00 — bị loại nhầm.) Quy ước vận hành: nhập file PO
 * tracking gốc vào sáng/ngày sau ngày file, rồi upload phiếu đi hàng từ ngày nhập trở đi.
 */
export function baselineSlipCutoff(batchCreatedAt: Date): Date {
  const VN_OFFSET_MS = 7 * 3600 * 1000;
  const vn = new Date(batchCreatedAt.getTime() + VN_OFFSET_MS);
  return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()) - VN_OFFSET_MS);
}

/** Đợt giao trước mốc chỉ được tính khi là phần VƯỢT nền (beyondBaseline). */
const sinceFilter = (since?: Date) => (since ? { OR: [{ eventDate: { gte: since } }, { beyondBaseline: true }] } : {});

export async function getSlipAggForAllLines(sinceEventDate?: Date): Promise<Map<string, SlipAgg>> {
  const rows = await prisma.poDeliveryEvent.groupBy({
    by: ["lineId"],
    where: { sourceShipmentSlipId: { not: null }, ...sinceFilter(sinceEventDate) },
    _sum: { quantity: true, value: true },
  });
  return new Map(rows.map((r) => [r.lineId, { qty: Number(r._sum.quantity ?? 0), value: Number(r._sum.value ?? 0) }]));
}

async function getSlipAggForLine(lineId: string, sinceEventDate?: Date): Promise<SlipAgg> {
  const agg = await prisma.poDeliveryEvent.aggregate({
    where: { lineId, sourceShipmentSlipId: { not: null }, ...sinceFilter(sinceEventDate) },
    _sum: { quantity: true, value: true },
  });
  return { qty: Number(agg._sum.quantity ?? 0), value: Number(agg._sum.value ?? 0) };
}

export interface LineDeliveryFields {
  deliveredValue: number;
  remainingValue: number;
  totalDeliveredQty: number;
  remainingQty: number | null;
  statusRaw: string;
}

/**
 * Tính deliveredValue/remainingValue/totalDeliveredQty/remainingQty/statusRaw của 1 dòng PO =
 * "nền" (baselineDeliveredValue/baselineDeliveredQty/baselineClosed — từ lần nhập file PO
 * tracking Excel gần nhất) CỘNG THÊM tổng các đợt giao do Phiếu đi hàng sinh ra. Nhờ tách
 * riêng "nền", nhập lại file PO tracking (ghi đè nền) không làm mất phần đã giao qua Phiếu đi
 * hàng đã ghi nhận sau đó.
 */
export function computeLineDeliveryFields(
  line: {
    poValue: number;
    poQuantity: number | null;
    baselineDeliveredValue: number;
    baselineDeliveredQty: number | null;
    baselineClosed: boolean;
    // Đóng thủ công qua nút "Kết thúc đơn" (xem setPoManualClosed) — có hiệu lực TƯƠNG ĐƯƠNG
    // baselineClosed (ép statusRaw = "Kết thúc" dù chưa giao đủ), nhưng khác ở chỗ chỉ đổi qua
    // nút bấm, không bị 1 lần nhập lại file PO tracking Excel ghi đè/mở lại.
    manuallyClosed: boolean;
    // Hàng mẫu: giá trị luôn 0 nên KHÔNG được coi là "hết giá trị còn lại" — chỉ đóng khi giao đủ SL / đóng tay.
    isSample?: boolean;
    cancelledQty?: number;
    cancelledValue?: number;
  },
  slipAgg: SlipAgg
): LineDeliveryFields {
  const deliveredValue = line.baselineDeliveredValue + slipAgg.value;
  const totalDeliveredQty = (line.baselineDeliveredQty ?? 0) + slipAgg.qty;
  // Phần đã huỷ không còn nợ khách (po-line-state.ts).
  const cancelledQty = line.cancelledQty ?? 0;
  const cancelledValue = line.cancelledValue ?? 0;
  const remainingValue = Math.max(line.poValue - deliveredValue - cancelledValue, 0);
  const remainingQty = line.poQuantity != null ? Math.max(line.poQuantity - totalDeliveredQty - cancelledQty, 0) : null;
  const fullyDelivered =
    line.poQuantity != null ? totalDeliveredQty + cancelledQty >= line.poQuantity - 1e-9 : deliveredValue + cancelledValue >= line.poValue;
  // Hết giá trị còn lại (remainingValue = 0) thì cũng coi là xong, KỂ CẢ khi SL PO (nếu có)
  // chưa khớp đúng số đã giao — 1 số dòng lệch SL nhỏ do làm tròn/điều chỉnh giá không còn ý
  // nghĩa về tiền, theo anh Quân xác nhận: hết giá trị chưa giao thì không cần giao tiếp nữa.
  const noRemainingValue = !line.isSample && remainingValue === 0;
  const statusRaw =
    line.baselineClosed || line.manuallyClosed || fullyDelivered || noRemainingValue ? "Kết thúc" : "Đang thực hiện";
  return { deliveredValue, remainingValue, totalDeliveredQty, remainingQty, statusRaw };
}

/** Tính lại và ghi đè các trường tình trạng giao hàng của 1 dòng PO — dùng sau khi 1 Phiếu đi
 * hàng sinh/xoá đợt giao gắn với dòng đó, hoặc sau khi đổi cờ manuallyClosed.
 *
 * Chỉ cộng đợt giao Phiếu đi hàng có eventDate TỪ thời điểm nhập file PO tracking gần nhất của
 * CHÍNH dòng này trở đi — nền (baselineDeliveredValue) đã bao gồm mọi đợt giao trước đó rồi (xem
 * getSlipAggForAllLines). Thiếu điều kiện này khiến Phiếu đi hàng upload SAU nhưng ghi ngày giao
 * (slipDate) TRƯỚC mốc nhập file vẫn bị cộng thêm — đúng bug tái diễn 18/09/2026 (lần sửa trước
 * chỉ chặn ở đường nhập lại baseline, chưa chặn ở đường upload Phiếu đi hàng hàng ngày dùng hàm
 * này) — xem scripts/repair-redundant-slip-events.ts. */
export async function recomputeLineDeliveryFields(lineId: string): Promise<void> {
  const line = await prisma.poTrackingLine.findUnique({
    where: { id: lineId },
    select: {
      id: true,
      poValue: true,
      poQuantity: true,
      baselineDeliveredValue: true,
      baselineDeliveredQty: true,
      baselineClosed: true,
      manuallyClosed: true,
      isSample: true,
      cancelledQty: true,
      cancelledValue: true,
      importBatch: { select: { createdAt: true } },
    },
  });
  if (!line) return;
  const slipAgg = await getSlipAggForLine(lineId, line.importBatch ? baselineSlipCutoff(line.importBatch.createdAt) : undefined);
  const fields = computeLineDeliveryFields(
    {
      poValue: Number(line.poValue),
      poQuantity: line.poQuantity != null ? Number(line.poQuantity) : null,
      baselineDeliveredValue: Number(line.baselineDeliveredValue),
      baselineDeliveredQty: line.baselineDeliveredQty != null ? Number(line.baselineDeliveredQty) : null,
      baselineClosed: line.baselineClosed,
      manuallyClosed: line.manuallyClosed,
      isSample: line.isSample,
      cancelledQty: Number(line.cancelledQty ?? 0),
      cancelledValue: Number(line.cancelledValue ?? 0),
    },
    slipAgg
  );
  await prisma.poTrackingLine.update({ where: { id: lineId }, data: fields });
}

export interface SetPoManualClosedResult {
  updatedLineCount: number;
}

/**
 * Đóng/mở lại thủ công 1 PO (áp dụng cho MỌI dòng hàng cùng Số PO) — nút "Kết thúc đơn"/"Mở
 * lại đơn" ở trang Tiến độ giao hàng, dùng khi PO không cần giao tiếp dù chưa giao đủ SL/giá
 * trị. `lineWhere` dùng để giới hạn phạm vi theo quyền (vd chỉ đúng nhân viên sở hữu) — nếu
 * không có dòng nào khớp (PO không tồn tại hoặc không thuộc quyền), trả về updatedLineCount 0,
 * không update gì, để route gọi trả 404/403 phù hợp.
 */
export async function setPoManualClosed(
  poCode: string,
  closed: boolean,
  userId: string | null,
  lineWhere: Record<string, unknown> = {},
  reason: string | null = null
): Promise<SetPoManualClosedResult> {
  const lines = await prisma.poTrackingLine.findMany({
    where: { poCode, ...lineWhere },
    select: { id: true },
  });
  if (lines.length === 0) return { updatedLineCount: 0 };

  const lineIds = lines.map((l) => l.id);
  await prisma.poTrackingLine.updateMany({
    where: { id: { in: lineIds } },
    data: {
      manuallyClosed: closed,
      manuallyClosedAt: closed ? new Date() : null,
      manuallyClosedByUserId: closed ? userId : null,
      manualCloseReason: closed ? reason : null,
    },
  });
  for (const lineId of lineIds) {
    await recomputeLineDeliveryFields(lineId);
  }
  return { updatedLineCount: lineIds.length };
}

export interface ShipmentSlipDeliveryItem {
  itemCode: string | null;
  itemName: string;
  poSaleNumber: string | null;
  qtyActual: number | null;
}

export interface ApplyShipmentSlipResult {
  matchedCount: number;
  unmatchedItems: string[];
  // Số dòng hàng KHÔNG ghi đợt giao vì ngày phiếu trước mốc nhập PO tracking (nền đã bao gồm).
  skippedBeforeBaseline: number;
}

/** Số thứ tự xuất hiện của 1 dòng PO trong file PO tracking gốc — hậu tố cuối naturalKey (vd
 * "D01.26MQ11A::AA09180::2" → 2). Dùng để sắp xếp đúng thứ tự khi 1 PO có nhiều dòng cùng Mã
 * hàng, phân bổ SL giao trừ dần lần lượt theo đúng thứ tự này (không phải thứ tự DB trả về). */
function parseOccurrenceIndex(naturalKey: string): number {
  const n = Number(naturalKey.slice(naturalKey.lastIndexOf("::") + 2));
  return Number.isFinite(n) ? n : 0;
}

export interface AllocationCandidate {
  lineId: string;
  // SL còn có thể nhận thêm của dòng này TẠI THỜI ĐIỂM phân bổ (đã trừ phần đã giao qua nền +
  // các phiếu khác + phần đã phân bổ trong CHÍNH lần chạy này cho dòng đó).
  capacity: number;
}

export interface QtyAllocation {
  lineId: string;
  qty: number;
}

/**
 * Phân bổ 1 SL thực xuất vào NHIỀU dòng PO trùng Mã hàng trong cùng 1 PO (do file PO tracking
 * gốc tách nhiều dòng cùng mã, vd đặt 2 đợt giá khác nhau) — trừ dần LẦN LƯỢT theo đúng thứ tự
 * candidates truyền vào (gọi hàm này với candidates đã sắp xếp theo parseOccurrenceIndex): dòng
 * đầu nhận đủ phần còn thiếu của nó trước, dư ra mới sang dòng tiếp theo. Nếu tổng SL giao VƯỢT
 * quá tổng SL còn lại của mọi dòng (giao dư/PO đã điều chỉnh), phần dư dồn hết vào DÒNG CUỐI
 * CÙNG — không làm mất số liệu, giống cách 1 dòng đơn lẻ vẫn cho phép giao vượt SL PO.
 */
export function allocateQtyAcrossLines(qty: number, candidates: AllocationCandidate[]): QtyAllocation[] {
  const results: QtyAllocation[] = [];
  let remaining = qty;
  for (let i = 0; i < candidates.length; i++) {
    const isLast = i === candidates.length - 1;
    const c = candidates[i];
    const take = isLast ? remaining : Math.min(remaining, Math.max(0, c.capacity));
    if (take > 0) results.push({ lineId: c.lineId, qty: take });
    remaining -= take;
    if (remaining <= 0 && !isLast) break;
  }
  return results;
}

/** Bỏ hậu tố ".N" (số phiên bản, vd "SB00286.1" → "SB00286") khỏi mã hàng — 1 số nguồn dữ liệu
 * (Phiếu đi hàng, đơn AMIS) ghi mã hàng kèm hậu tố phiên bản mà nguồn khác (file PO tracking
 * Excel cũ) không có, dù cùng chỉ 1 sản phẩm. Dùng chung cho cả khớp Phiếu đi hàng
 * (findCandidateLines) lẫn đồng bộ PO từ AMIS (po-tracking-from-orders.ts). */
export function stripItemCodeVersionSuffix(itemCode: string): string {
  return itemCode.replace(/\.\d+$/, "");
}

const CANDIDATE_LINE_SELECT = {
  id: true,
  naturalKey: true,
  contractPrice: true,
  poValue: true,
  poQuantity: true,
  salesEmployeeId: true,
  baselineDeliveredQty: true,
  cancelledQty: true,
  // Mốc nhập file PO tracking gần nhất của dòng — đợt giao Phiếu đi hàng có ngày TRƯỚC mốc này đã nằm
  // trong "nền" rồi, không ghi lại (xem createEvent trong applyShipmentSlipDeliveries).
  importBatch: { select: { createdAt: true } },
} as const;

/**
 * Tìm dòng PO khớp 1 dòng hàng của Phiếu đi hàng — thử lần lượt nhiều cách trước khi báo
 * "không tìm thấy" (không suy đoán mờ, chỉ thử các cách khớp CHÍNH XÁC):
 * 1) Theo đúng Mã hàng (nếu có).
 * 2) Không khớp Mã hàng (hoặc thiếu Mã hàng) → thử theo đúng Tên hàng.
 * 3) Mã hàng có hậu tố ".N" (số phiên bản, vd "SB00286.1") mà cách 1/2 vẫn không ra kết quả —
 *    thử lại với mã đã BỎ hậu tố (vd "SB00286") — 1 số nguồn xuất (Phiếu đi hàng) thêm hậu tố
 *    phiên bản mà file PO tracking gốc không có. Chỉ thử khi mã thật sự có hậu tố (khác mã gốc).
 */
async function findCandidateLines(poCode: string, itemCode: string | null, itemName: string) {
  if (itemCode) {
    const byCode = await prisma.poTrackingLine.findMany({ where: { poCode, itemCode }, select: CANDIDATE_LINE_SELECT });
    if (byCode.length > 0) return byCode;
  }
  const byName = await prisma.poTrackingLine.findMany({ where: { poCode, itemName }, select: CANDIDATE_LINE_SELECT });
  if (byName.length > 0) return byName;
  if (itemCode) {
    const stripped = stripItemCodeVersionSuffix(itemCode);
    if (stripped !== itemCode) {
      const byStrippedCode = await prisma.poTrackingLine.findMany({
        where: { poCode, itemCode: stripped },
        select: CANDIDATE_LINE_SELECT,
      });
      if (byStrippedCode.length > 0) return byStrippedCode;
    }
  }
  return [] as Awaited<ReturnType<typeof prisma.poTrackingLine.findMany<{ where: { poCode: string }; select: typeof CANDIDATE_LINE_SELECT }>>>;
}

/** Nền (file PO tracking) phủ `baseline` SL đầu tiên; phiếu có `prior` SL phiếu trước nó và SL `qty` thì phần vượt nền là bao nhiêu. */
export const excessBeyondBaseline = (prior: number, qty: number, baseline: number) => Math.max(0, Math.min(qty, prior + qty - baseline));

const itemGroupKey =(itemCode: string | null, itemName: string) => (itemCode ? stripItemCodeVersionSuffix(itemCode) : `name:${itemName}`);
const sameItem = (a: { itemCode: string | null; itemName: string }, b: { itemCode: string | null; itemName: string }) =>
  (!!a.itemCode && !!b.itemCode && stripItemCodeVersionSuffix(a.itemCode) === stripItemCodeVersionSuffix(b.itemCode)) || a.itemName === b.itemName;

/** Tổng SL thực xuất của cùng PO + mặt hàng trên các phiếu KHÁC có ngày trước mốc và xếp TRƯỚC phiếu này (theo ngày, rồi số phiếu). */
async function priorSlipQtyBeforeCutoff(item: ShipmentSlipDeliveryItem, cutoff: Date, slipDate: Date, slipNumber: string, slipId: string): Promise<number> {
  const rows = await prisma.shipmentSlipItem.findMany({
    where: { poSaleNumber: item.poSaleNumber, qtyActual: { gt: 0 }, shipmentSlip: { id: { not: slipId }, slipDate: { lt: cutoff, not: null } } },
    select: { itemCode: true, itemName: true, qtyActual: true, shipmentSlip: { select: { slipDate: true, slipNumber: true } } },
  });
  let sum = 0;
  for (const r of rows) {
    const d = r.shipmentSlip.slipDate!;
    const before = d < slipDate || (d.getTime() === slipDate.getTime() && r.shipmentSlip.slipNumber < slipNumber);
    if (before && sameItem(r, item)) sum += Number(r.qtyActual);
  }
  return sum;
}

/**
 * Đồng bộ đợt giao từ 1 Phiếu đi hàng vào các dòng PO tracking tương ứng — khớp theo Số PO
 * (poSaleNumber = PoTrackingLine.poCode) + Mã hàng (hoặc Tên hàng nếu thiếu mã, xem
 * findCandidateLines để biết đầy đủ thứ tự thử khớp). Nếu khớp đúng
 * 1 dòng thì ghi thẳng; nếu khớp NHIỀU dòng cùng Mã hàng (PO tách nhiều dòng cùng mã) thì phân
 * bổ SL trừ dần lần lượt theo đúng thứ tự trong file gốc (xem allocateQtyAcrossLines) — chỉ áp
 * dụng khi MỌI dòng khớp đều có SL PO (mới tính được "còn nhận được bao nhiêu"), nếu không thì
 * không suy đoán, báo mơ hồ như cũ. Giá trị giao = SL × đơn giá CỦA ĐÚNG DÒNG nhận phần đó (Giá
 * HĐ, hoặc suy ra G.Trị PO / SL PO nếu thiếu Giá HĐ) — bỏ qua dòng nào không có cách tính đơn giá.
 *
 * Xoá hết các đợt giao CŨ do CHÍNH phiếu này sinh ra trước khi tạo lại — để nhập lại/sửa phiếu
 * không bị tính trùng.
 */
export async function applyShipmentSlipDeliveries(
  slipId: string,
  slipDate: Date | null,
  items: ShipmentSlipDeliveryItem[]
): Promise<ApplyShipmentSlipResult> {
  const previouslyTouchedLines = await prisma.poDeliveryEvent.findMany({
    where: { sourceShipmentSlipId: slipId },
    select: { lineId: true },
    distinct: ["lineId"],
  });
  await prisma.poDeliveryEvent.deleteMany({ where: { sourceShipmentSlipId: slipId } });

  const touchedLineIds = new Set<string>(previouslyTouchedLines.map((r) => r.lineId));
  const unmatchedItems: string[] = [];
  let matchedCount = 0;
  let skippedBeforeBaseline = 0;
  const thisSlip = await prisma.shipmentSlip.findUnique({ where: { id: slipId }, select: { slipNumber: true } });
  // SL đã xét trong CHÍNH phiếu này cho từng nhóm (PO + mặt hàng) trước mốc — cộng vào phần "phiếu trước đó".
  const preQtyThisRun = new Map<string, number>();

  // "created" = đã ghi đợt giao; "noPrice" = thiếu đơn giá.
  async function createEvent(
    line: { id: string; contractPrice: number | null; poValue: number; poQuantity: number | null; salesEmployeeId: string | null },
    qty: number,
    beyondBaseline = false
  ): Promise<"created" | "noPrice"> {
    const unitPrice =
      line.contractPrice != null
        ? line.contractPrice
        : line.poQuantity != null && line.poQuantity > 0
        ? line.poValue / line.poQuantity
        : null;
    if (unitPrice == null) return "noPrice";
    await prisma.poDeliveryEvent.create({
      data: {
        lineId: line.id,
        salesEmployeeId: line.salesEmployeeId,
        eventDate: slipDate ?? new Date(),
        quantity: qty,
        value: qty * unitPrice,
        sequence: 0,
        sourceShipmentSlipId: slipId,
        beyondBaseline,
      },
    });
    touchedLineIds.add(line.id);
    return "created";
  }

  for (const item of items) {
    // 2 trường hợp dưới đây trước đây bị BỎ QUA ÂM THẦM (không ghi vào unmatchedItems) — người
    // upload không thấy cảnh báo gì dù toàn bộ dòng hàng không được ghi nhận, chỉ phát hiện ra
    // khi thấy số liệu giao hàng không đổi. Nay báo rõ lý do để biết ngay cần map lại cột nào.
    if (!item.poSaleNumber) {
      unmatchedItems.push(`${item.itemCode ?? item.itemName} (thiếu Số PO — kiểm tra lại cột đã map)`);
      continue;
    }
    if (!item.qtyActual || item.qtyActual <= 0) {
      unmatchedItems.push(`${item.poSaleNumber} / ${item.itemCode ?? item.itemName} (thiếu SL thực xuất — kiểm tra lại cột đã map)`);
      continue;
    }

    const candidates = await findCandidateLines(item.poSaleNumber, item.itemCode, item.itemName);

    if (candidates.length === 0) {
      unmatchedItems.push(`${item.poSaleNumber} / ${item.itemCode ?? item.itemName} (không tìm thấy dòng PO khớp)`);
      continue;
    }

    // Phiếu có ngày TRƯỚC mốc nhập file PO tracking: file (nền) đã ghi 1 phần đợt giao trước mốc, nhưng có thể
    // THIẾU (bug 17/10/2026: file 03/10 thiếu nhiều phiếu cuối tháng 9 → dòng PO vẫn báo chưa giao/quá hạn).
    // Nền coi như phủ các phiếu SỚM NHẤT; phiếu này chỉ ghi phần vượt nền (beyondBaseline).
    let qty = item.qtyActual;
    let beyond = false;
    const cutoff = candidates[0].importBatch ? baselineSlipCutoff(candidates[0].importBatch.createdAt) : null;
    if (cutoff && (slipDate ?? new Date()) < cutoff) {
      const groupKey = `${item.poSaleNumber}::${itemGroupKey(item.itemCode, item.itemName)}`;
      const baselineQty = candidates.reduce((s, c) => s + Number(c.baselineDeliveredQty ?? 0), 0);
      const prior = (await priorSlipQtyBeforeCutoff(item, cutoff, slipDate!, thisSlip?.slipNumber ?? "", slipId)) + (preQtyThisRun.get(groupKey) ?? 0);
      preQtyThisRun.set(groupKey, (preQtyThisRun.get(groupKey) ?? 0) + item.qtyActual);
      qty = excessBeyondBaseline(prior, item.qtyActual, baselineQty);
      if (qty <= 0) {
        skippedBeforeBaseline++;
        continue;
      }
      beyond = true;
    }

    if (candidates.length === 1) {
      const line = candidates[0];
      const res = await createEvent(
        { id: line.id, contractPrice: line.contractPrice != null ? Number(line.contractPrice) : null, poValue: Number(line.poValue), poQuantity: line.poQuantity != null ? Number(line.poQuantity) : null, salesEmployeeId: line.salesEmployeeId },
        qty,
        beyond
      );
      if (res === "noPrice") {
        unmatchedItems.push(`${item.poSaleNumber} / ${item.itemCode ?? item.itemName} (không có đơn giá để tính giá trị)`);
        continue;
      }
      if (res === "created") matchedCount++;
      continue;
    }

    // Nhiều dòng cùng Mã hàng trong 1 PO — trừ dần lần lượt theo đúng thứ tự xuất hiện trong
    // file PO tracking gốc. Chỉ tự trừ dần được khi MỌI dòng khớp đều có SL PO.
    if (candidates.some((c) => c.poQuantity == null)) {
      unmatchedItems.push(
        `${item.poSaleNumber} / ${item.itemCode ?? item.itemName} (khớp nhiều dòng nhưng thiếu SL PO ở ít nhất 1 dòng, không tự trừ dần được)`
      );
      continue;
    }

    const sorted = [...candidates].sort((a, b) => parseOccurrenceIndex(a.naturalKey) - parseOccurrenceIndex(b.naturalKey));
    const allocCandidates: AllocationCandidate[] = [];
    for (const c of sorted) {
      const otherSlipAgg = await getSlipAggForLine(c.id, c.importBatch ? baselineSlipCutoff(c.importBatch.createdAt) : undefined); // đợt CŨ của chính phiếu này đã xoá ở trên
      // otherSlipAgg đã gồm cả đợt vừa ghi ở các dòng hàng trước của chính phiếu này (đã nằm trong DB) — cộng thêm
      // lần nữa là trừ hai lần, số giao bị dồn vào dòng cuối (lỗi D11.26DT08A, 28/11/2026).
      const used = Number(c.baselineDeliveredQty ?? 0) + otherSlipAgg.qty;
      allocCandidates.push({ lineId: c.id, capacity: Number(c.poQuantity) - used - Number(c.cancelledQty ?? 0) });
    }

    const allocations = allocateQtyAcrossLines(qty, allocCandidates);
    let anyAllocated = false;
    let anyPriceMissing = false;
    for (const alloc of allocations) {
      const line = sorted.find((c) => c.id === alloc.lineId)!;
      const res = await createEvent(
        { id: line.id, contractPrice: line.contractPrice != null ? Number(line.contractPrice) : null, poValue: Number(line.poValue), poQuantity: Number(line.poQuantity), salesEmployeeId: line.salesEmployeeId },
        alloc.qty,
        beyond
      );
      if (res === "created") anyAllocated = true;
      else if (res === "noPrice") anyPriceMissing = true;
    }
    if (anyAllocated) matchedCount++;
    if (anyPriceMissing) {
      unmatchedItems.push(`${item.poSaleNumber} / ${item.itemCode ?? item.itemName} (1 phần không có đơn giá để tính giá trị)`);
    }
  }

  for (const lineId of touchedLineIds) {
    await recomputeLineDeliveryFields(lineId);
  }

  return { matchedCount, unmatchedItems, skippedBeforeBaseline };
}

export interface ResyncAllShipmentSlipsResult {
  totalSlips: number;
  totalMatched: number;
  totalUnmatchedItems: number;
  unmatchedSamples: string[];
}

/**
 * Nút "Đồng bộ lại giao hàng" ở trang Phiếu đi hàng — chạy lại applyShipmentSlipDeliveries cho
 * TOÀN BỘ phiếu đã có trong DB, dùng khi anh nghi ngờ số liệu giao hàng chưa cập nhật đúng sau
 * khi upload (vd dòng PO tương ứng được nhập/sửa SAU khi phiếu đã upload, hoặc phiếu trước đó
 * chưa khớp được do thiếu dữ liệu Số PO/SL thực xuất mà nay đã bổ sung). An toàn để chạy lặp
 * lại nhiều lần — mỗi phiếu chỉ xoá+tạo lại đúng phần đợt giao CỦA CHÍNH NÓ (sourceShipmentSlipId
 * = slip.id), không đụng đợt giao của phiếu khác hay của file PO tracking Excel.
 */
export async function resyncAllShipmentSlipDeliveries(): Promise<ResyncAllShipmentSlipsResult> {
  const slips = await prisma.shipmentSlip.findMany({
    select: {
      id: true,
      slipDate: true,
      items: { select: { itemCode: true, itemName: true, poSaleNumber: true, qtyActual: true } },
    },
  });

  let totalMatched = 0;
  let totalUnmatchedItems = 0;
  const unmatchedSamples: string[] = [];

  for (const slip of slips) {
    const items: ShipmentSlipDeliveryItem[] = slip.items.map((i) => ({
      itemCode: i.itemCode,
      itemName: i.itemName,
      poSaleNumber: i.poSaleNumber,
      qtyActual: i.qtyActual != null ? Number(i.qtyActual) : null,
    }));
    const result = await applyShipmentSlipDeliveries(slip.id, slip.slipDate, items);
    totalMatched += result.matchedCount;
    totalUnmatchedItems += result.unmatchedItems.length;
    for (const u of result.unmatchedItems) {
      if (unmatchedSamples.length < 50) unmatchedSamples.push(u);
    }
  }

  return { totalSlips: slips.length, totalMatched, totalUnmatchedItems, unmatchedSamples };
}
