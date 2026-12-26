import { prisma, normalizeCustomerCode } from "@hoanggia/db";
import {
  analyzeCustomerRisk,
  monthDrop,
  type MonthDrop,
  sortCustomerRisks,
  type CustomerRiskInput,
  type CustomerRiskResult,
} from "./customer-risk";

export interface CustomerRiskReport {
  /** Khách sụt giá trị quá ngưỡng giữa 2 tháng trọn gần nhất. */
  monthDrops: (MonthDrop & { customerName: string; employeeId: string | null })[];
  rows: CustomerRiskResult[];
  /** Ngày đặt hàng mới nhất trong toàn hệ thống — dùng để người đọc biết dữ liệu tính đến lúc nào. */
  latestOrderDate: Date | null;
  /** Số ngày dữ liệu đơn hàng đang chậm so với hôm nay. Đồng bộ AMIS chạy hằng ngày nên bình
   * thường là 0-2 ngày (cuối tuần khách không đặt hàng); nếu con số này lớn tức là đồng bộ đang
   * lỗi và MỌI cảnh báo bên dưới đều bị thổi phồng thêm đúng bằng ngần ấy ngày — cảnh báo rõ cho
   * người đọc thay vì để họ hoảng vì một loạt báo động giả. */
  dataLagDays: number;
  /** Tổng số khách hàng đã đưa vào phân tích (đủ số lần đặt tối thiểu). */
  analyzedCustomerCount: number;
}

/**
 * Danh sách khách hàng có nguy cơ mất, phạm vi theo quyền: SALES chỉ thấy khách của chính mình,
 * ADMIN thấy tất cả (hoặc lọc theo 1 nhân viên).
 *
 * Gom khách theo customerName vì đây là khoá chung duy nhất đáng tin giữa các nguồn dữ liệu
 * (customerCode có đơn có đơn không) — cùng cách gom đã dùng cho "khách hàng mới/cũ" ở
 * lib/week-plan.ts, giữ nhất quán toàn hệ thống.
 */
export async function getCustomerRiskReport(options: {
  onlyEmployeeId?: string;
}): Promise<CustomerRiskReport> {
  // LUÔN đọc đơn hàng của TOÀN CÔNG TY, không lọc theo nhân viên ngay từ truy vấn — việc lọc chỉ
  // áp ở bước cuối, theo người ĐANG phụ trách khách.
  //
  // Lý do (đã phát hiện qua dữ liệu thật khi kiểm thử): khách được bàn giao giữa các NVKD sẽ trông
  // như "đã ngừng mua hàng" nếu chỉ nhìn trong phạm vi 1 nhân viên. Ví dụ thật: Panasonic Hưng Yên
  // do anh Quân phụ trách tới 28/06 rồi bàn giao cho chị Dung — khách vẫn đặt đều đặn vài ngày 1
  // lần tới 17/08, nhưng phạm vi riêng của anh Quân lại báo "im lặng 63 ngày, nguy cơ cao, 713
  // triệu". Cảnh báo kiểu đó khiến NVKD gọi hỏi khách "sao ngừng đặt hàng" trong khi khách vẫn mua
  // bình thường — sai nghiêm trọng và làm mất niềm tin vào toàn bộ tính năng. Nhịp đặt hàng là đặc
  // tính của KHÁCH với CÔNG TY, không phải với từng nhân viên.
  const orders = await prisma.order.findMany({
    where: {
      orderDate: { not: null },
      // Đơn đã huỷ không thể hiện nhu cầu mua hàng thật -> không dùng để dựng nhịp đặt hàng.
      status: { not: "CANCELLED" },
    },
    select: {
      customerName: true,
      customerCode: true,
      orderDate: true,
      totalValue: true,
      salesEmployeeId: true,
      salesEmployee: { select: { id: true, name: true } },
    },
    orderBy: { orderDate: "asc" },
  });

  if (orders.length === 0) {
    return { rows: [], monthDrops: [], latestOrderDate: null, dataLagDays: 0, analyzedCustomerCount: 0 };
  }

  // Khách mua theo vụ / dự án (NVKD tích ở trang Chăm sóc) KHÔNG chấm theo nhịp đặt hàng — giữa hai vụ im lặng là
  // bình thường; họ được nhắc riêng theo lịch vụ (xem lib/customer-season.ts).
  const nonRegular = await prisma.customer.findMany({
    where: { buyingPattern: { not: "REGULAR" }, mergedIntoId: null },
    select: { customerCode: true, customerName: true },
  });
  // Khách đã gộp: đơn của mã phụ tính vào mã chính (một nhịp đặt hàng). Khách khoá tạm: không cảnh báo.
  // Khớp theo mã trước; chỉ khớp theo tên khi đơn không có mã (mã đang dùng có thể trùng tên mã đã khoá).
  const hidden = await prisma.customer.findMany({
    where: { OR: [{ mergedIntoId: { not: null } }, { lockedAt: { not: null } }] },
    select: { customerCode: true, customerName: true, lockedAt: true, mergedInto: { select: { customerCode: true, customerName: true, lockedAt: true } } },
  });
  const hiddenByCode = new Map(hidden.map((c) => [normalizeCustomerCode(c.customerCode), c]));
  const hiddenByName = new Map(hidden.map((c) => [c.customerName.trim().toLowerCase(), c]));
  const skipCodes = new Set(nonRegular.map((c) => normalizeCustomerCode(c.customerCode)));
  const skipNames = new Set(nonRegular.map((c) => c.customerName.trim().toLowerCase()));

  const byCustomer = new Map<string, CustomerRiskInput>();
  for (const raw of orders) {
    const h = raw.customerCode ? hiddenByCode.get(normalizeCustomerCode(raw.customerCode)) : hiddenByName.get(raw.customerName.trim().toLowerCase());
    if (h && (h.mergedInto ?? h).lockedAt) continue;
    const o = h?.mergedInto ? { ...raw, customerCode: h.mergedInto.customerCode, customerName: h.mergedInto.customerName } : raw;
    if (
      (o.customerCode && skipCodes.has(normalizeCustomerCode(o.customerCode))) ||
      skipNames.has(o.customerName.trim().toLowerCase())
    ) {
      continue;
    }
    if (!o.orderDate) continue;
    let entry = byCustomer.get(o.customerName);
    if (!entry) {
      entry = {
        customerName: o.customerName,
        customerCode: o.customerCode,
        employeeId: o.salesEmployeeId,
        employeeName: o.salesEmployee?.name ?? null,
        orders: [],
      };
      byCustomer.set(o.customerName, entry);
    }
    // Nhân viên phụ trách lấy theo đơn GẦN NHẤT (orders đã sắp tăng dần) — khách có thể được
    // chuyển giao giữa các NVKD, người cần liên hệ là người đang phụ trách hiện tại.
    if (o.salesEmployee) {
      entry.employeeId = o.salesEmployeeId;
      entry.employeeName = o.salesEmployee.name;
    }
    if (o.customerCode) entry.customerCode = o.customerCode;
    entry.orders.push({ orderDate: o.orderDate, totalValue: Number(o.totalValue) });
  }

  const latestOrderDate = orders[orders.length - 1].orderDate!;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const latestDay = new Date(
    latestOrderDate.getFullYear(),
    latestOrderDate.getMonth(),
    latestOrderDate.getDate()
  );
  const dataLagDays = Math.max(0, Math.round((today.getTime() - latestDay.getTime()) / 86_400_000));

  const rows: CustomerRiskResult[] = [];
  let analyzedCustomerCount = 0;
  const monthDrops: CustomerRiskReport["monthDrops"] = [];
  for (const input of byCustomer.values()) {
    // Phân quyền/lọc theo NGƯỜI ĐANG PHỤ TRÁCH khách (lấy từ đơn gần nhất toàn công ty ở trên) —
    // sau khi đã tính nhịp trên toàn bộ lịch sử mua hàng của khách.
    if (options.onlyEmployeeId && input.employeeId !== options.onlyEmployeeId) continue;

    const uniqueDays = new Set(
      input.orders.map((o) => `${o.orderDate.getFullYear()}-${o.orderDate.getMonth()}-${o.orderDate.getDate()}`)
    );
    if (uniqueDays.size >= 4) analyzedCustomerCount++;
    const drop = monthDrop(input.orders, today);
    if (drop) monthDrops.push({ ...drop, customerName: input.customerName, employeeId: input.employeeId });
    const result = analyzeCustomerRisk(input, today);
    if (result) rows.push(result);
  }

  return {
    rows: sortCustomerRisks(rows),
    monthDrops,
    latestOrderDate,
    dataLagDays,
    analyzedCustomerCount,
  };
}
