import {
  prisma,
  OrderStatus,
  resolveEmployeeIdByCode,
  resolveEmployeeIdByName,
  extractNameFromAmisLabel,
  getManagedAmisEmployeeCodes,
  syncPoTrackingFromOrders,
  isSampleMapping,
  isSampleOrder,
} from "@hoanggia/db";
import { logger } from "../logger";
import { isExcludedRevenueStatus, savePurchaseLines } from "./purchaseLines";

const AMIS_BASE_URL = process.env.AMIS_BASE_URL || "https://crmconnect.misa.vn";

export interface SyncOutcome {
  status: "SUCCESS" | "FAILED";
  recordsSynced: number;
  message?: string;
}

interface AmisProductMapping {
  product_code?: string | null;
  description?: string | null;
  unit?: string | null;
  amount?: number | null; // số lượng
  price?: number | null; // đơn giá
  total?: number | null; // thành tiền
  stock_name?: string | null; // kho
  custom_field3?: string | null; // "Số PO/Mã hàng KH" theo mẫu phiếu Hoàng Gia
  // Cột ghi chú tuỳ biến (tuỳ mẫu phiếu) — nơi ghi "Hàng mẫu", xem isSampleMapping.
  custom_field4?: string | null;
  custom_field6?: string | null;
  custom_field7?: string | null;
}

export interface AmisSaleOrder {
  id: number;
  sale_order_no: string;
  sale_order_name?: string | null;
  custom_field4?: string | null;
  account_name: string | null;
  account_code: string | null;
  sale_order_date: string | null;
  created_date?: string | null;
  deadline_date: string | null;
  // Ngày giao hàng thực tế AMIS ghi nhận — khác với deadline_date (hạn giao dự kiến).
  delivery_date: string | null;
  status: string | null;
  delivery_status: string | null;
  revenue_status: string | null; // "Tình trạng ghi doanh số": Bản nháp | Đề nghị ghi | Đã ghi | Huỷ ghi
  sale_order_amount: number | null;
  currency_type?: string | null;
  exchange_rate?: number | null;
  total_summary: number | null;
  // Giá trị hàng đã giao cộng dồn — dùng để tính "còn lại chưa giao" cho đơn giao 1 phần.
  total_amount_delivered_summary: number | null;
  employee_code: string | null;
  recorded_sale_users_name: string | null;
  owner_name: string | null;
  modified_date: string;
  is_deleted: boolean | null;
  sale_order_product_mappings: AmisProductMapping[] | null;
}

interface AmisListResponse {
  success: boolean;
  code: number;
  data: AmisSaleOrder[] | null;
  error_message?: string | null;
}

interface AmisProductLedger {
  product_code: string | null;
  product_category_name: string | null;
  usage_unit_name: string | null;
  main_stock_quantity: number; // Số tồn theo đơn vị tính chính
}

interface AmisProductLedgerPageResponse {
  success: boolean;
  total_pages: number;
  data: AmisProductLedger[] | null;
  error_message?: string | null;
}

/** Đăng nhập bằng AppID + mã bảo mật, trả về Bearer token — xem crmconnect.misa.vn/docs-v2. */
export async function getAmisToken(appId: string, clientSecret: string): Promise<string> {
  const res = await fetch(`${AMIS_BASE_URL}/api/v2/Account`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: appId, client_secret: clientSecret }),
  });
  const json = (await res.json()) as { success: boolean; data?: string; user_msg?: string };
  if (!res.ok || !json.success || !json.data) {
    throw new Error(json.user_msg || "Không lấy được token AMIS — kiểm tra lại AppID/mã bảo mật");
  }
  return json.data;
}

export async function fetchSaleOrdersPage(
  token: string,
  appId: string,
  page: number,
  pageSize: number
): Promise<AmisSaleOrder[]> {
  const url = `${AMIS_BASE_URL}/api/v2/SaleOrders?page=${page}&pageSize=${pageSize}&orderBy=modified_date&isDescending=true`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Clientid: appId },
  });
  const json = (await res.json()) as AmisListResponse;
  if (!res.ok || !json.success) {
    throw new Error(json.error_message || `Gọi AMIS SaleOrders thất bại (HTTP ${res.status})`);
  }
  return json.data ?? [];
}

async function fetchProductLedgerPage(
  token: string,
  appId: string,
  page: number,
  pageSize: number
): Promise<{ rows: AmisProductLedger[]; totalPages: number }> {
  const url = `${AMIS_BASE_URL}/api/v2/Stocks/product_ledger?page=${page}&pageSize=${pageSize}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Clientid: appId },
  });
  const json = (await res.json()) as AmisProductLedgerPageResponse;
  // Endpoint này trả "success": false ngay cả khi HTTP 200 và data hợp lệ (đã xác nhận thật
  // qua gọi trực tiếp, xem scripts/inspect-amis-inventory.ts) — quirk riêng của AMIS cho API
  // này, khác với SaleOrders. Chỉ coi là lỗi khi HTTP không OK hoặc data null (API báo lỗi
  // thật thì data luôn null).
  if (!res.ok || json.data == null) {
    throw new Error(json.error_message || `Gọi AMIS Stocks/product_ledger thất bại (HTTP ${res.status})`);
  }
  return { rows: json.data, totalPages: json.total_pages };
}

/**
 * Đồng bộ tồn kho từ AMIS ("GET /api/v2/Stocks/product_ledger", cùng API CRM đang dùng cho đơn
 * hàng — không cần credential riêng của AMIS Kế Toán). Ghi đè toàn bộ bảng mỗi lần chạy — chỉ
 * cần số dư MỚI NHẤT, gộp theo product_code trên toàn công ty (không tách theo từng kho, vì
 * trang Hàng hoá chỉ cần 1 cột tồn kho chung).
 */
async function syncProductInventory(token: string, appId: string): Promise<number> {
  const pageSize = 50; // max cho phép của API này
  const byCode = new Map<string, AmisProductLedger>();

  const first = await fetchProductLedgerPage(token, appId, 0, pageSize);
  for (const r of first.rows) if (r.product_code) byCode.set(r.product_code, r);
  const totalPages = Math.min(first.totalPages, 500); // giới hạn an toàn ~25.000 mã hàng

  // ~20.000 mã hàng / 50 mỗi trang ≈ 400 trang — gọi tuần tự sẽ rất chậm (nhiều phút), gộp
  // 8 trang/đợt chạy song song để đồng bộ thủ công qua nút "Đồng bộ ngay" không bị timeout.
  const CONCURRENCY = 8;
  for (let batchStart = 1; batchStart < totalPages; batchStart += CONCURRENCY) {
    const pages = Array.from(
      { length: Math.min(CONCURRENCY, totalPages - batchStart) },
      (_, i) => batchStart + i
    );
    const results = await Promise.all(pages.map((p) => fetchProductLedgerPage(token, appId, p, pageSize)));
    for (const { rows } of results) {
      for (const r of rows) if (r.product_code) byCode.set(r.product_code, r);
    }
  }

  await prisma.$transaction([
    prisma.productInventory.deleteMany({}),
    prisma.productInventory.createMany({
      data: Array.from(byCode.values()).map((r) => ({
        itemCode: r.product_code!,
        quantity: r.main_stock_quantity ?? 0,
        unit: r.usage_unit_name || null,
        categoryName: r.product_category_name || null,
      })),
    }),
  ]);

  return byCode.size;
}

/**
 * Theo yêu cầu: hệ thống AMIS không cập nhật đúng thông tin giao hàng cho các đơn đặt
 * trước tháng 4/2026, nên các đơn này không được đưa vào hệ thống (số liệu tiến độ giao
 * hàng sẽ sai). Đơn không có sale_order_date thì không loại trừ theo mốc này.
 */
const ORDER_DATE_CUTOFF = new Date("2026-04-01T00:00:00.000Z");

function isBeforeOrderDateCutoff(saleOrderDate: string | null): boolean {
  if (!saleOrderDate) return false;
  const d = new Date(saleOrderDate);
  return !Number.isNaN(d.getTime()) && d < ORDER_DATE_CUTOFF;
}

/**
 * AMIS dùng "status" (Chưa/Đang thực hiện) và "delivery_status" (Chưa/Đang/Đã giao hàng) —
 * ưu tiên delivery_status vì gần với khái niệm "quá hạn giao hàng" của hệ thống mình hơn.
 */
function mapAmisStatus(deliveryStatus: string | null, status: string | null): OrderStatus {
  if (deliveryStatus === "Đã giao hàng") return OrderStatus.DELIVERED;
  if (deliveryStatus === "Đang giao hàng") return OrderStatus.PARTIAL_DELIVERED;
  if (status === "Đang thực hiện") return OrderStatus.CONFIRMED;
  return OrderStatus.NEW;
}

/** Giá trị đơn KHÔNG gồm hàng mẫu (hàng mẫu không tính doanh số): trừ thành tiền các dòng mẫu; đơn mẫu cả đơn = 0. */
function orderValueExcludingSamples(o: AmisSaleOrder): number {
  const total = o.sale_order_amount ?? o.total_summary ?? 0;
  if (isSampleOrder(o)) return 0;
  const sample = (o.sale_order_product_mappings ?? []).filter((m) => isSampleMapping(m)).reduce((s, m) => s + (m.total ?? (m.amount ?? 0) * (m.price ?? 0)), 0);
  return Math.max(0, total - sample);
}

/** Ghi đè toàn bộ bảng hàng hoá của 1 đơn — khớp với cách AMIS xử lý khi sửa đơn hàng. */
async function syncOrderItems(orderId: string, mappings: AmisProductMapping[] | null, wholeOrderSample = false) {
  await prisma.orderItem.deleteMany({ where: { orderId } });
  if (!mappings?.length) return;

  await prisma.orderItem.createMany({
    data: mappings.map((m, i) => ({
      orderId,
      lineOrder: i,
      itemCode: m.product_code || null,
      itemName: m.description || m.product_code || "(Không rõ tên hàng)",
      unit: m.unit || null,
      quantity: m.amount ?? 0,
      unitPrice: m.price ?? 0,
      totalPrice: m.total ?? 0,
      warehouse: m.stock_name || null,
      poCustomerItemCode: isSampleMapping(m) ? null : m.custom_field3?.trim() || null,
      isSample: wholeOrderSample || isSampleMapping(m),
    })),
  });
}

/**
 * Đồng bộ 1 đơn hàng nếu người phụ trách nằm trong danh sách nhân viên đang quản lý
 * (managedCodes), không ở trạng thái ghi doanh số Bản nháp/Huỷ ghi, và ngày đặt hàng
 * không trước mốc ORDER_DATE_CUTOFF — bỏ qua đơn của nhân viên/phòng ban khác, và xoá
 * khỏi hệ thống nếu đơn đã đồng bộ trước đó nhưng nay không còn thoả các điều kiện trên.
 * Trả về true nếu đơn được đồng bộ (nằm trong phạm vi quản lý), false nếu bỏ qua.
 */
async function upsertOrderFromAmis(o: AmisSaleOrder, managedCodes: Set<string>): Promise<boolean> {
  const existing = await prisma.order.findFirst({
    where: { OR: [{ amisOrderId: o.id }, { orderCode: o.sale_order_no }] },
    select: { id: true, source: true, deliveryVerifiedManually: true, deliveredValue: true },
  });

  // Đơn đã được đối chiếu/sửa thủ công (vd theo Sổ chi tiết bán hàng kế toán, khi phát hiện
  // AMIS CRM báo sai) — không đụng vào nữa dù AMIS báo loại trừ (revenue_status/cutoff), để
  // không xoá mất bản ghi đã xác minh đúng là có thật.
  if (existing?.deliveryVerifiedManually) return false;

  if (isExcludedRevenueStatus(o.revenue_status) || isBeforeOrderDateCutoff(o.sale_order_date)) {
    // CHỈ xoá nếu bản ghi đang có ĐÃ TỪNG đến từ chính AMIS (source khác MANUAL) — nghĩa là
    // trước đây hợp lệ, nay AMIS báo loại trừ (đổi trạng thái/ngày) nên đúng là nên xoá theo.
    // Nếu bản ghi trùng "Số PO" (orderCode) này là đơn NHẬP THỦ CÔNG (tính năng "Thêm đơn thủ
    // công" — khách gửi PO nhưng CHƯA kịp lên AMIS), thì việc AMIS đang thấy nó ở trạng thái
    // "Bản nháp"/trước mốc cutoff chỉ có nghĩa là AMIS CHƯA GHI NHẬN xong, KHÔNG có nghĩa đơn
    // đó không có thật — xoá trong trường hợp này từng làm mất đúng những đơn NVKD tự thêm tay,
    // trong khi thực tế đơn đó vẫn đang chờ AMIS xử lý. Bỏ qua, giữ nguyên bản ghi thủ công.
    if (existing && existing.source !== "MANUAL") {
      await prisma.order.delete({ where: { id: existing.id } }); // cascade xoá luôn OrderItem
    }
    return false;
  }

  const rawNameLabel = o.recorded_sale_users_name || o.owner_name || null;
  const salesEmployeeNameRaw = rawNameLabel ? extractNameFromAmisLabel(rawNameLabel) : null;

  let salesEmployeeId: string | null = null;
  if (o.employee_code && managedCodes.has(o.employee_code)) {
    salesEmployeeId = await resolveEmployeeIdByCode(o.employee_code);
  } else if (!o.employee_code && salesEmployeeNameRaw) {
    // Một số đơn AMIS không điền employee_code — thử khớp theo tên trong đội đang quản lý.
    salesEmployeeId = await resolveEmployeeIdByName(salesEmployeeNameRaw);
  }

  if (!salesEmployeeId) return false; // ngoài phạm vi quản lý (nhân viên/phòng ban khác) — bỏ qua

  const firstItem = o.sale_order_product_mappings?.[0];
  const poCode = firstItem?.custom_field3?.trim() || null;

  const data = {
    orderCode: o.sale_order_no,
    amisOrderId: o.id,
    source: "AMIS_API",
    customerName: o.account_name || "(Không rõ khách hàng)",
    customerCode: o.account_code,
    salesEmployeeNameRaw,
    salesEmployeeId,
    orderDate: o.sale_order_date ? new Date(o.sale_order_date) : null,
    amisCreatedAt: o.created_date ? new Date(o.created_date) : null,
    expectedDeliveryDate: o.deadline_date ? new Date(o.deadline_date) : null,
    actualDeliveryDate: o.delivery_date ? new Date(o.delivery_date) : null,
    status: o.is_deleted ? OrderStatus.CANCELLED : mapAmisStatus(o.delivery_status, o.status),
    totalValue: orderValueExcludingSamples(o),
    // "price" trên dòng hàng theo ngoại tệ, còn total/sale_order_amount AMIS đã quy ra VND.
    currency: o.currency_type || "VND",
    exchangeRate: o.currency_type && o.currency_type !== "VND" ? o.exchange_rate || 1 : 1,
    deliveredValue: o.total_amount_delivered_summary ?? 0,
    poCode,
    rawData: o as object,
  };

  const order = existing
    ? await prisma.order.update({ where: { id: existing.id }, data })
    : await prisma.order.create({ data });

  await syncOrderItems(order.id, o.sale_order_product_mappings, isSampleOrder(o));
  await recordDeliveryDelta({
    orderId: order.id,
    salesEmployeeId,
    previousDeliveredValue: existing ? Number(existing.deliveredValue) : 0,
    newDeliveredValue: Number(data.deliveredValue),
    // Đơn đã tồn tại: coi delta là phát hiện NGAY LÚC ĐỒNG BỘ NÀY (đúng thời điểm ta biết
    // tin này). Đơn mới lần đầu thấy: nếu đã có sẵn deliveredValue > 0 (vd đơn được tạo và
    // giao xong giữa 2 lần đồng bộ), dùng actualDeliveryDate của đơn làm mốc thay vì "bây
    // giờ" — tránh dồn giá trị đã giao từ trước vào đúng ngày đồng bộ, làm phồng tháng hiện tại.
    fallbackOccurredAt: data.actualDeliveryDate ?? new Date(),
    isNewOrder: !existing,
  });
  return true;
}

/**
 * Ghi 1 dòng lịch sử chênh lệch giá trị đã giao (xem model OrderDeliveryEvent) nếu có thay
 * đổi — bỏ qua nếu deliveredValue không đổi giữa 2 lần đồng bộ (trường hợp phổ biến nhất,
 * đơn chưa có gì mới).
 */
async function recordDeliveryDelta(params: {
  orderId: string;
  salesEmployeeId: string | null;
  previousDeliveredValue: number;
  newDeliveredValue: number;
  fallbackOccurredAt: Date;
  isNewOrder: boolean;
}): Promise<void> {
  const delta = params.newDeliveredValue - params.previousDeliveredValue;
  if (delta === 0) return;

  await prisma.orderDeliveryEvent.create({
    data: {
      orderId: params.orderId,
      salesEmployeeId: params.salesEmployeeId,
      deltaValue: delta,
      deliveredValueAfter: params.newDeliveredValue,
      occurredAt: params.isNewOrder ? params.fallbackOccurredAt : new Date(),
    },
  });
}

/**
 * Lần mua gần nhất của từng khách (theo tên AMIS) — dùng cho Kế hoạch tuần để loại "khách cũ" khỏi mục khách mới liên hệ.
 * Tính MỌI đơn của công ty (không giới hạn nhân viên, kể cả trước 01/04/2026): bỏ đơn nháp/huỷ/từ chối, đơn đã xoá và đơn hàng mẫu.
 */
export function collectPurchases(orders: AmisSaleOrder[], into: Map<string, { code: string | null; at: Date }> = new Map()) {
  for (const o of orders) {
    if (!o.account_name || !o.sale_order_date || o.is_deleted || isExcludedRevenueStatus(o.revenue_status) || isSampleOrder(o)) continue;
    const at = new Date(o.sale_order_date);
    if (Number.isNaN(at.getTime())) continue;
    const cur = into.get(o.account_name);
    if (!cur || at > cur.at) into.set(o.account_name, { code: o.account_code ?? cur?.code ?? null, at });
  }
  return into;
}

async function savePurchases(map: Map<string, { code: string | null; at: Date }>) {
  for (const [name, v] of map) {
    await prisma.$executeRaw`INSERT INTO customer_purchase_history ("accountName","accountCode","lastOrderAt","updatedAt")
      VALUES (${name}, ${v.code}, ${v.at}, now())
      ON CONFLICT ("accountName") DO UPDATE SET "lastOrderAt" = GREATEST(customer_purchase_history."lastOrderAt", EXCLUDED."lastOrderAt"),
        "accountCode" = COALESCE(EXCLUDED."accountCode", customer_purchase_history."accountCode"), "updatedAt" = now()`;
  }
}

/**
 * Nạp toàn bộ lịch sử đơn trên AMIS (chỉ đọc): lần mua gần nhất của khách + từng dòng hàng (purchase_lines).
 * Chạy lại được; cuối lượt dọn các dòng của đơn không còn trên AMIS.
 */
export async function runPurchaseHistoryBackfill(triggeredBy: string): Promise<SyncOutcome> {
  const startedAt = new Date();
  const log = await prisma.syncLog.create({ data: { jobType: "AMIS_PURCHASE_LINES", status: "RUNNING", triggeredBy } });
  try {
    const appId = process.env.AMIS_APP_ID;
    const clientSecret = process.env.AMIS_CLIENT_SECRET;
    if (!appId || !clientSecret) throw new Error("Thiếu AMIS_APP_ID/AMIS_CLIENT_SECRET trong biến môi trường của worker");
    const token = await getAmisToken(appId, clientSecret);
    const pageSize = 100;
    const maxPages = 2000;
    const all = new Map<string, { code: string | null; at: Date }>();
    let scanned = 0;
    let lines = 0;
    let page = 0;
    for (; page < maxPages; page++) {
      const orders = await fetchSaleOrdersPage(token, appId, page, pageSize);
      scanned += orders.length;
      collectPurchases(orders, all);
      lines += await savePurchaseLines(orders);
      if (orders.length < pageSize) break;
      await new Promise((r) => setTimeout(r, 300)); // nhẹ tay với AMIS
    }
    if (scanned === 0) throw new Error("AMIS không trả về đơn nào");
    if (page >= maxPages) throw new Error(`Vượt ${maxPages} trang đơn AMIS, lịch sử chưa đủ`);
    await prisma.purchaseLine.deleteMany({ where: { syncedAt: { lt: startedAt } } });
    await savePurchases(all);
    const message = `Lịch sử mua: rà ${scanned} đơn trên AMIS, ghi nhận ${all.size} khách, ${lines} dòng hàng.`;
    await prisma.syncLog.update({ where: { id: log.id }, data: { status: "SUCCESS", finishedAt: new Date(), recordsSynced: lines, message } });
    logger.info(message);
    return { status: "SUCCESS", recordsSynced: lines, message };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lỗi không xác định";
    logger.error("Nạp lịch sử mua từ AMIS thất bại:", message);
    await prisma.syncLog.update({ where: { id: log.id }, data: { status: "FAILED", finishedAt: new Date(), message } });
    return { status: "FAILED", recordsSynced: 0, message };
  }
}

/** Lịch 02:30 hằng ngày: chạy khi chưa từng nạp, khi lần gần nhất lỗi, và mỗi Chủ nhật (bắt đơn bị xoá hẳn trên AMIS). */
export async function runPurchaseHistoryBackfillIfNeeded(now: Date = new Date()): Promise<void> {
  const last = await prisma.syncLog.findFirst({
    where: { jobType: "AMIS_PURCHASE_LINES" },
    orderBy: { startedAt: "desc" },
    select: { status: true },
  });
  const sundayVN = new Date(now.getTime() + 7 * 3600_000).getUTCDay() === 0;
  if (last?.status !== "SUCCESS" || sundayVN) await runPurchaseHistoryBackfill("CRON");
}

/**
 * Đồng bộ đơn hàng từ MISA AMIS CRM Open API — CHỈ lấy đơn của nhân viên đang được quản
 * lý trong hệ thống (active, đã gán mã AMIS tại trang Nhân viên), bỏ qua đơn của phòng
 * ban/nhân viên khác trong cùng công ty, và bỏ qua đơn đặt trước 01/04/2026 (xem
 * ORDER_DATE_CUTOFF). Chỉ lấy đơn có modified_date mới hơn lần đồng bộ thành công gần
 * nhất (incremental) — lần đầu chạy giới hạn 180 ngày gần nhất.
 */
export async function runAmisOrderSync(triggeredBy: string, opts: { light?: boolean } = {}): Promise<SyncOutcome> {
  const syncLog = await prisma.syncLog.create({
    data: { jobType: "AMIS_ORDER_SYNC", status: "RUNNING", triggeredBy },
  });

  try {
    const appId = process.env.AMIS_APP_ID;
    const clientSecret = process.env.AMIS_CLIENT_SECRET;
    if (!appId || !clientSecret) {
      throw new Error("Thiếu AMIS_APP_ID/AMIS_CLIENT_SECRET trong biến môi trường của worker");
    }

    const managedCodes = await getManagedAmisEmployeeCodes();
    if (managedCodes.size === 0) {
      throw new Error(
        "Chưa có nhân viên nào được gán mã AMIS — vào trang Nhân viên điền mã AMIS trước khi đồng bộ"
      );
    }

    const token = await getAmisToken(appId, clientSecret);

    const lastSuccess = await prisma.syncLog.findFirst({
      where: { jobType: "AMIS_ORDER_SYNC", status: "SUCCESS", cursor: { not: null } },
      orderBy: { startedAt: "desc" },
    });
    const cursorDate = lastSuccess?.cursor ? new Date(lastSuccess.cursor) : null;
    const safetyWindowStart = new Date();
    safetyWindowStart.setDate(safetyWindowStart.getDate() - 180);
    const cutoff = cursorDate ?? safetyWindowStart;

    const pageSize = 100;
    let page = 0;
    let processed = 0;
    let scanned = 0;
    let newestModified: Date | null = null;
    const purchases = new Map<string, { code: string | null; at: Date }>();
    const changed: AmisSaleOrder[] = [];

    while (page < 200) {
      // giới hạn an toàn 200 trang (~20.000 đơn) đề phòng lỗi logic cursor gây lặp vô hạn
      const orders = await fetchSaleOrdersPage(token, appId, page, pageSize);
      if (orders.length === 0) break;

      let reachedCutoff = false;
      for (const o of orders) {
        const modifiedDate = new Date(o.modified_date);
        if (modifiedDate <= cutoff) {
          reachedCutoff = true;
          break; // API sort theo modified_date giảm dần, gặp bản ghi cũ hơn cutoff là dừng
        }
        if (!newestModified || modifiedDate > newestModified) newestModified = modifiedDate;
        scanned++;
        collectPurchases([o], purchases);
        changed.push(o);
        const synced = await upsertOrderFromAmis(o, managedCodes);
        if (synced) processed++;
      }
      if (reachedCutoff || orders.length < pageSize) break;
      page++;
    }

    // Lịch sử mua (khách mới/cũ của Kế hoạch tuần): lỗi ở đây không làm hỏng đồng bộ đơn.
    await savePurchases(purchases).catch((e) => logger.error("Cập nhật lịch sử mua lỗi:", e));
    // Lỗi ghi dòng mua không làm hỏng đồng bộ đơn; ghi SyncLog FAILED để lượt 02:30 nạp lại toàn bộ (con trỏ đã đi qua các đơn này).
    await savePurchaseLines(changed).catch(async (e) => {
      const message = e instanceof Error ? e.message : "Lỗi không xác định";
      logger.error("Cập nhật dòng mua lỗi:", message);
      await prisma.syncLog.create({ data: { jobType: "AMIS_PURCHASE_LINES", status: "FAILED", triggeredBy, finishedAt: new Date(), message } });
    });

    logger.info(`Đồng bộ đơn hàng AMIS thành công: ${processed}/${scanned} đơn thuộc phạm vi quản lý`);

    // Đồng bộ tiếp Tiến độ giao hàng (PoTrackingLine) từ Order/OrderItem vừa cập nhật ở trên —
    // thay cho việc anh gửi lại file Excel PO tracking (từ nay chỉ dùng làm dữ liệu gốc ban
    // đầu). Chạy như 1 bước riêng NGAY TRONG cùng lần đồng bộ này (không cần thao tác thêm) —
    // lỗi ở bước này không làm hỏng kết quả đồng bộ Đơn hàng đã thành công ở trên, chỉ gộp vào
    // message chung để anh thấy ngay trên trang Đơn hàng, đồng thời ghi 1 SyncLog riêng
    // (jobType AMIS_PO_TRACKING_SYNC) để có audit trail chi tiết hơn khi cần tra cứu.
    if (opts.light) {
      if (processed > 0) await syncPoTrackingFromOrders().catch((e) => logger.error("Đồng bộ tiến độ (chạy nhẹ) lỗi:", e));
      const message = `Quét nhanh: ${scanned} đơn mới sửa trên AMIS, đồng bộ ${processed} đơn thuộc phạm vi quản lý.`;
      await prisma.syncLog.update({
        where: { id: syncLog.id },
        data: { status: "SUCCESS", finishedAt: new Date(), recordsSynced: processed, cursor: (newestModified ?? cursorDate ?? new Date(0)).toISOString(), message },
      });
      return { status: "SUCCESS", recordsSynced: processed, message };
    }

    const poTrackingLog = await prisma.syncLog.create({
      data: { jobType: "AMIS_PO_TRACKING_SYNC", status: "RUNNING", triggeredBy },
    });
    let poTrackingMessage: string;
    try {
      const r = await syncPoTrackingFromOrders();
      poTrackingMessage = `Tiến độ giao hàng: rà soát ${r.ordersScanned} đơn, tạo mới ${r.linesCreated}, cập nhật ${r.linesUpdated}, gộp lại ${r.linesMigrated} dòng từ dữ liệu Excel cũ${r.staleLinesClosed > 0 ? `, tự đóng ${r.staleLinesClosed} dòng mã cũ đã đổi trên AMIS` : ""}${
        r.ambiguousGroups.length > 0 ? `, ${r.ambiguousGroups.length} nhóm cần rà soát tay (mã hàng trùng số dòng không khớp)` : ""
      }.`;
      await prisma.syncLog.update({
        where: { id: poTrackingLog.id },
        data: {
          status: "SUCCESS",
          finishedAt: new Date(),
          recordsSynced: r.linesCreated + r.linesUpdated + r.linesMigrated,
          message: r.ambiguousGroups.length > 0 ? `${poTrackingMessage} ${r.ambiguousGroups.slice(0, 20).join("; ")}` : poTrackingMessage,
        },
      });
      logger.info(`Đồng bộ Tiến độ giao hàng từ AMIS thành công: ${poTrackingMessage}`);
    } catch (poErr) {
      const poMessage = poErr instanceof Error ? poErr.message : "Lỗi không xác định";
      logger.error("Đồng bộ Tiến độ giao hàng từ AMIS thất bại:", poMessage);
      await prisma.syncLog.update({
        where: { id: poTrackingLog.id },
        data: { status: "FAILED", finishedAt: new Date(), message: poMessage },
      });
      poTrackingMessage = `Tiến độ giao hàng: đồng bộ thất bại (${poMessage}).`;
    }

    // Đồng bộ tồn kho (bảng ProductInventory) — cùng API CRM, không cần lần gọi/đăng nhập riêng.
    // Lỗi ở bước này không làm hỏng kết quả đồng bộ Đơn hàng/Tiến độ giao hàng đã thành công ở
    // trên, chỉ gộp vào message chung.
    const inventoryLog = await prisma.syncLog.create({
      data: { jobType: "AMIS_INVENTORY_SYNC", status: "RUNNING", triggeredBy },
    });
    let inventoryMessage: string;
    try {
      const count = await syncProductInventory(token, appId);
      inventoryMessage = `Tồn kho: đồng bộ ${count} mã hàng.`;
      await prisma.syncLog.update({
        where: { id: inventoryLog.id },
        data: { status: "SUCCESS", finishedAt: new Date(), recordsSynced: count, message: inventoryMessage },
      });
      logger.info(`Đồng bộ Tồn kho từ AMIS thành công: ${count} mã hàng`);
    } catch (invErr) {
      const invMessage = invErr instanceof Error ? invErr.message : "Lỗi không xác định";
      logger.error("Đồng bộ Tồn kho từ AMIS thất bại:", invMessage);
      await prisma.syncLog.update({
        where: { id: inventoryLog.id },
        data: { status: "FAILED", finishedAt: new Date(), message: invMessage },
      });
      inventoryMessage = `Tồn kho: đồng bộ thất bại (${invMessage}).`;
    }

    const combinedMessage = `Đã quét ${scanned} đơn trên AMIS, đồng bộ ${processed} đơn thuộc phạm vi quản lý. ${poTrackingMessage} ${inventoryMessage}`;
    await prisma.syncLog.update({
      where: { id: syncLog.id },
      data: {
        status: "SUCCESS",
        finishedAt: new Date(),
        recordsSynced: processed,
        cursor: (newestModified ?? cursorDate ?? new Date(0)).toISOString(),
        message: combinedMessage,
      },
    });

    return { status: "SUCCESS", recordsSynced: processed, message: combinedMessage };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lỗi không xác định";
    logger.error("Đồng bộ đơn hàng AMIS thất bại:", message);
    await prisma.syncLog.update({
      where: { id: syncLog.id },
      data: { status: "FAILED", finishedAt: new Date(), message },
    });
    return { status: "FAILED", recordsSynced: 0, message };
  }
}
