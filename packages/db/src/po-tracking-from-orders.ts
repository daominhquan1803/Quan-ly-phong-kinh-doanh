import { prisma } from "./index";
import { computeLineDeliveryFields, getSlipAggForAllLines, stripItemCodeVersionSuffix } from "./po-delivery-sync";
import { zeroSampleLineValues } from "./sample-lines";
import { reapplyCancellations } from "./po-line-state";

/**
 * Đồng bộ PoTrackingLine (Tiến độ giao hàng) TRỰC TIẾP từ Order/OrderItem đã đồng bộ AMIS —
 * thay cho việc anh phải gửi lại file Excel PO tracking (từ nay chỉ dùng làm dữ liệu gốc ban
 * đầu, không gửi lại nữa). Số PO trong AMIS CHÍNH LÀ Order.orderCode (= AMIS "sale_order_no")
 * — đã xác nhận bằng dữ liệu thật, không phải suy đoán (vd đơn D08.26DT52A anh báo "không tìm
 * thấy" đã có sẵn trong Order với đúng 4 dòng hàng khớp y hệt phiếu đi hàng anh upload).
 *
 * QUAN TRỌNG — tránh đếm trùng phần đã giao: hàm này CHỈ ghi các trường TĨNH của PO (SL đặt,
 * giá, khách hàng, hạn giao...), KHÔNG lấy trạng thái/giá trị đã giao từ AMIS. Phần "đã giao"
 * tiếp tục tính 100% từ Phiếu đi hàng như hiện tại (qua baseline + PoDeliveryEvent đã có) —
 * nếu lấy luôn số liệu giao hàng của AMIS thì sẽ cộng trùng với Phiếu đi hàng (AMIS và Phiếu
 * đi hàng đều phản ánh CÙNG 1 lần giao thật ngoài đời, cộng cả 2 sẽ ra số gấp đôi).
 *
 * Chạy sau mỗi lần đồng bộ AMIS đơn hàng thành công (xem apps/worker/src/sync/amis.ts) — dùng
 * lại đúng nút "Đồng bộ AMIS" đã có trên trang Đơn hàng, không cần thao tác gì thêm.
 */
export interface SyncPoTrackingFromOrdersResult {
  ordersScanned: number;
  linesCreated: number;
  linesUpdated: number;
  // Đổi mã hàng của dòng đã có sẵn (từ file Excel PO tracking cũ) sang đúng cách AMIS ghi mã —
  // vd Excel ghi "SB00286", AMIS ghi "SB00286.1" cho cùng 1 sản phẩm. Gộp vào đúng dòng cũ (giữ
  // nguyên baseline/lịch sử đã giao) thay vì tạo dòng mới → tránh tính GẤP ĐÔI giá trị PO.
  linesMigrated: number;
  // Trường hợp không tự gộp được chắc chắn (số dòng trùng mã không khớp giữa AMIS và Excel cũ)
  // — vẫn tạo dòng mới từ AMIS để không mất dữ liệu, nhưng liệt kê ra để rà soát tay tránh
  // trùng giá trị PO.
  ambiguousGroups: string[];
  // Dòng tiến độ mà đơn AMIS không còn mã hàng đó (mã đã đổi/bỏ trên AMIS) và CHƯA có phiếu giao nào — đã tự xoá (hoặc đóng nếu còn đợt giao) để không báo "chưa giao" sai và không cộng trùng G.Trị PO.
  staleLinesClosed: number;
}

/**
 * Dòng tiến độ "mồ côi": đơn AMIS hiện không còn mã hàng này (mã bị đổi/bỏ trên AMIS, dòng cũ còn sót từ file Excel PO tracking)
 * và CHƯA giao gì (không baseline, không phiếu) → đóng. Dòng đã có giao hàng thì KHÔNG tự đóng (cần người rà soát, vì lịch sử giao
 * đang nằm trên dòng đó). Đã xác nhận bằng đơn D10.26DT02A (mã cũ AA071320.2 đã đổi thành ST10028, dòng cũ báo sai 34,4 triệu chưa giao).
 */
export function isStaleLineToClose(
  line: { manuallyClosed: boolean; baselineClosed: boolean; baselineDeliveredQty: number | null; baselineDeliveredValue: number },
  slipAgg: { qty: number; value: number }
): boolean {
  return (
    !line.manuallyClosed &&
    !line.baselineClosed &&
    (line.baselineDeliveredQty ?? 0) === 0 &&
    line.baselineDeliveredValue === 0 &&
    slipAgg.qty === 0 &&
    slipAgg.value === 0
  );
}


/** Đơn giá VND của dòng PO: đơn ngoại tệ (vd USD 0,0169 × 25.000 = 422,5) phải quy đổi trước khi nhân số lượng. */
export function toVndPrice(unitPrice: number, exchangeRate: number): number {
  return Math.round(unitPrice * exchangeRate * 1e6) / 1e6;
}

/** So 2 ngày chỉ theo năm/tháng/ngày (bỏ giờ) — AMIS và Excel PO tracking có thể lưu cùng 1 ngày
 * lệch vài giây/giờ do quy đổi múi giờ khác nhau, so đúng cả giờ sẽ trượt oan khi thật ra là
 * cùng 1 ngày. */
function sameDay(a: Date | null, b: Date | null): boolean {
  if (!a || !b) return a === b;
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** `orderCodes` (tuỳ chọn) giới hạn phạm vi chỉ 1 số PO cụ thể — dùng để đồng bộ lại đúng 1 PO
 * theo yêu cầu, hoặc để kiểm thử trên tập nhỏ trước khi chạy toàn bộ. Bỏ trống = chạy hết. */
export async function syncPoTrackingFromOrders(orderCodes?: string[]): Promise<SyncPoTrackingFromOrdersResult> {
  const orders = await prisma.order.findMany({
    where: { salesEmployeeId: { not: null }, ...(orderCodes ? { orderCode: { in: orderCodes } } : {}) },
    select: {
      orderCode: true,
      customerCode: true,
      salesEmployeeId: true,
      orderDate: true,
      expectedDeliveryDate: true,
      status: true,
      exchangeRate: true,
      items: {
        select: { lineOrder: true, itemCode: true, itemName: true, quantity: true, unitPrice: true, totalPrice: true, unit: true, poCustomerItemCode: true, isSample: true },
        orderBy: { lineOrder: "asc" },
      },
    },
  });

  const slipAggByLine = await getSlipAggForAllLines();

  let linesCreated = 0;
  let linesUpdated = 0;
  let linesMigrated = 0;
  let staleLinesClosed = 0;
  const ambiguousGroups: string[] = [];

  for (const order of orders) {
    if (order.items.length === 0) continue;
    const poCode = order.orderCode;
    const rate = Number(order.exchangeRate);
    const baselineClosed = order.status === "CANCELLED";

    // Gom dòng hàng AMIS theo ĐÚNG mã hàng (giữ thứ tự lineOrder = thứ tự AMIS trả về, tương
    // đương "thứ tự xuất hiện trong file" của cách làm Excel cũ).
    const amisGroups = new Map<string, typeof order.items>();
    for (const item of order.items) {
      const key = item.itemCode ?? item.itemName ?? "?";
      if (!amisGroups.has(key)) amisGroups.set(key, []);
      amisGroups.get(key)!.push(item);
    }

    const existingLines = await prisma.poTrackingLine.findMany({
      where: { poCode },
      select: {
        id: true,
        naturalKey: true,
        itemCode: true,
        itemName: true,
        baselineDeliveredValue: true,
        baselineDeliveredQty: true,
        baselineClosed: true,
        manuallyClosed: true,
        poQuantity: true,
        contractPrice: true,
        requestedDeliveryDate: true,
        note: true,
        isStock: true,
        _count: { select: { cancellations: true } },
      },
      orderBy: { naturalKey: "asc" },
    });
    // Nhóm dòng đã có sẵn theo mã GỐC (đã bỏ hậu tố ".N") để dò khả năng gộp với dữ liệu Excel
    // cũ ghi thiếu hậu tố phiên bản.
    const existingByBaseCode = new Map<string, typeof existingLines>();
    for (const line of existingLines) {
      const code = line.itemCode ?? line.itemName ?? "?";
      const base = stripItemCodeVersionSuffix(code);
      if (!existingByBaseCode.has(base)) existingByBaseCode.set(base, []);
      existingByBaseCode.get(base)!.push(line);
    }
    const claimedExistingIds = new Set<string>();

    for (const [itemKey, items] of amisGroups) {
      const targets: ((typeof existingLines)[number] | null)[] = new Array(items.length).fill(null);

      // 1) Khớp thẳng theo naturalKey CHO TỪNG occurrence độc lập (không yêu cầu cả nhóm phải
      //    khớp hết mới dùng — 1 nhóm có thể vừa có occurrence khớp thẳng vừa có occurrence cần
      //    khớp theo mã gốc ở bước 2, xử lý riêng từng dòng để không bỏ sót/tạo trùng).
      for (let i = 0; i < items.length; i++) {
        const key = `${poCode}::${itemKey}::${i + 1}`;
        const match = existingLines.find((l) => l.naturalKey === key && !claimedExistingIds.has(l.id));
        if (match) {
          targets[i] = match;
          claimedExistingIds.add(match.id);
        }
      }

      // 2) Các occurrence CHƯA khớp thẳng — dò theo mã GỐC (bỏ hậu tố ".N") trong dữ liệu đã có
      //    sẵn (thường là dòng cũ từ Excel PO tracking, ghi thiếu hậu tố phiên bản AMIS đang
      //    dùng). Chỉ ghép khi số dòng CÒN THIẾU đúng bằng số dòng cũ CÒN LẠI (chưa bị chiếm) —
      //    không suy đoán ghép nhầm khi số lượng không khớp.
      const missingIdx = targets.map((t, i) => (t == null ? i : -1)).filter((i) => i >= 0);
      if (missingIdx.length > 0) {
        const base = stripItemCodeVersionSuffix(itemKey);
        const candidates = (existingByBaseCode.get(base) ?? []).filter((l) => !claimedExistingIds.has(l.id));
        if (candidates.length === missingIdx.length) {
          missingIdx.forEach((idx, k) => {
            targets[idx] = candidates[k];
            claimedExistingIds.add(candidates[k].id);
          });
        } else if (candidates.length > 0) {
          // Có dòng cũ cùng mã gốc nhưng SỐ LƯỢNG không khớp — không suy đoán ghép nhầm, tạo
          // dòng mới từ AMIS để không mất dữ liệu, nhưng báo lại để anh rà soát tránh trùng.
          ambiguousGroups.push(
            `${poCode} / ${itemKey} (${missingIdx.length} dòng AMIS cần khớp, ${candidates.length} dòng cũ còn lại cùng mã gốc "${base}")`
          );
        }
      }

      // 3) Vẫn còn dòng chưa khớp — mã hàng đổi HẲN (không chỉ khác hậu tố phiên bản), thường do
      //    đã sửa lại mã hàng đúng trên file Excel PO tracking nhưng AMIS chưa cập nhật lại theo
      //    (còn ghi mã cũ) — đã xác nhận bằng dữ liệu thật (PO D05.26NT27A: Excel ghi "ST07800",
      //    AMIS còn "AA07800", cùng 1 mặt hàng, CÙNG itemName). Dò theo Tên hàng + SL PO + Giá HĐ
      //    GIỐNG HỆT trong các dòng CÒN LẠI của CHÍNH PO này — BẮT BUỘC khớp cả Tên hàng, không
      //    chỉ SL+Giá: đã kiểm chứng qua dữ liệu thật rằng riêng SL+Giá (+ Hạn giao, vốn CHUNG cho
      //    mọi dòng hàng trong 1 PO nên không có tác dụng phân biệt) khớp trùng ngẫu nhiên giữa 2
      //    mặt hàng THẬT SỰ KHÁC NHAU khá thường xuyên trong cùng 1 PO (933 nhóm nghi trùng khi
      //    soát thử, nhiều nhóm rõ ràng là 2 mã hàng khác nhau chỉ tình cờ cùng SL/Giá) — nếu ghép
      //    theo điều kiện lỏng đó sẽ merge nhầm 2 dòng hàng khác nhau, làm mất/trộn lẫn lịch sử
      //    giao hàng. Chỉ ghép khi khớp DUY NHẤT 1 dòng, không suy đoán khi khớp nhiều dòng hoặc
      //    không dòng nào (giữ đúng tinh thần "không suy đoán ghép nhầm" của 2 bước trên).
      const matchedByCodeChange = new Set<number>();
      for (const idx of targets.map((t, i) => (t == null ? i : -1)).filter((i) => i >= 0)) {
        const item = items[idx];
        const qty = Number(item.quantity);
        const price = toVndPrice(Number(item.unitPrice), rate);
        const candidates = existingLines.filter(
          (l) =>
            !claimedExistingIds.has(l.id) &&
            l.itemName === item.itemName &&
            item.itemName != null &&
            Number(l.poQuantity) === qty &&
            Number(l.contractPrice) === (item.isSample ? 0 : price) &&
            sameDay(l.requestedDeliveryDate, order.expectedDeliveryDate)
        );
        if (candidates.length === 1) {
          targets[idx] = candidates[0];
          claimedExistingIds.add(candidates[0].id);
          matchedByCodeChange.add(idx);
        }
      }

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const poQuantity = Number(item.quantity);
        // Hàng mẫu: giá 0 → G.Trị PO, giá trị giao và doanh số đều 0 (SL vẫn theo dõi).
        const contractPrice = item.isSample ? 0 : toVndPrice(Number(item.unitPrice), rate);
        // KHÔNG dùng item.totalPrice (= "total" của AMIS) làm G.Trị PO — đã xác nhận bằng dữ
        // liệu thật rằng field này của AMIS BAO GỒM thuế GTGT 8% (vd SL 22.300 × Giá 280 =
        // 6.244.000, nhưng AMIS "total" = 6.743.520 = ×1.08), trong khi "G.Trị PO" ở file Excel
        // PO tracking cũ KHÔNG gồm thuế (đúng bằng SL × Giá HĐ). Tính lại theo đúng công thức
        // cũ để giữ nhất quán số liệu — nếu dùng thẳng total sẽ làm G.Trị PO tăng vọt 8% ngay
        // khi 1 dòng PO cũ (từ Excel) được đồng bộ lại từ AMIS.
        const poValue = poQuantity * contractPrice;
        const existing = targets[i];

        const slipAgg = existing ? slipAggByLine.get(existing.id) ?? { qty: 0, value: 0 } : { qty: 0, value: 0 };
        // Đơn ngoại tệ: đợt giao/huỷ đã ghi trước đó tính theo đơn giá chưa quy đổi → tính lại theo giá VND.
        // Chỉ đợt sinh từ phiếu đi hàng; giá trị nhập từ Excel đã là VND.
        if (existing && rate !== 1) {
          await prisma.$executeRaw`UPDATE po_delivery_events SET value = quantity * ${contractPrice}::numeric WHERE "lineId" = ${existing.id} AND "sourceShipmentSlipId" IS NOT NULL`;
          await prisma.$executeRaw`UPDATE po_line_cancellations SET value = qty * ${contractPrice}::numeric WHERE "lineId" = ${existing.id}`;
          slipAgg.value = slipAgg.qty * contractPrice;
        }

        const computed = computeLineDeliveryFields(
          {
            poValue,
            poQuantity,
            baselineDeliveredValue: existing ? Number(existing.baselineDeliveredValue) : 0,
            baselineDeliveredQty: existing?.baselineDeliveredQty != null ? Number(existing.baselineDeliveredQty) : 0,
            baselineClosed: existing ? existing.baselineClosed || baselineClosed : baselineClosed,
            manuallyClosed: existing?.manuallyClosed ?? false,
            isSample: item.isSample,
          },
          slipAgg
        );

        // Khớp ở bước 3 (SL+Giá+Hạn giao, mã hàng khác hẳn) nghĩa là mã hàng đã được SỬA ĐÚNG
        // trên file Excel PO tracking nhưng AMIS còn ghi mã cũ — giữ nguyên mã hàng đang có
        // (từ Excel), KHÔNG ghi đè lại bằng mã cũ của AMIS, để không xoá mất bản sửa của anh.
        const itemCode = matchedByCodeChange.has(i) && existing ? existing.itemCode : item.itemCode;

        const data = {
          nvkdCodeRaw: null,
          salesEmployeeId: order.salesEmployeeId,
          customerCode: order.customerCode,
          poCode,
          itemCode,
          itemName: item.itemName,
          customerItemCode: item.poCustomerItemCode,
          poDate: order.orderDate,
          poQuantity,
          unit: item.unit,
          contractPrice,
          requestedDeliveryDate: order.expectedDeliveryDate,
          poValue,
          isSample: item.isSample,
          baselineClosed: existing ? existing.baselineClosed || baselineClosed : baselineClosed,
          ...computed,
        };

        if (existing) {
          const isMigration = existing.naturalKey !== `${poCode}::${itemKey}::${i + 1}`;
          await prisma.poTrackingLine.update({
            where: { id: existing.id },
            data: { ...data, naturalKey: `${poCode}::${itemKey}::${i + 1}` },
          });
          if (isMigration) linesMigrated++;
          else linesUpdated++;
        } else {
          await prisma.poTrackingLine.create({
            data: { ...data, naturalKey: `${poCode}::${itemKey}::${i + 1}`, baselineDeliveredValue: 0, baselineDeliveredQty: 0 },
          });
          linesCreated++;
        }
      }
    }

    // Dòng cũ không khớp với mã hàng nào của đơn AMIS hiện tại (không bị "chiếm" ở trên) và chưa giao gì → đóng.
    for (const l of existingLines) {
      if (claimedExistingIds.has(l.id)) continue;
      const slipAgg = slipAggByLine.get(l.id) ?? { qty: 0, value: 0 };
      const stale = isStaleLineToClose(
        {
          manuallyClosed: l.manuallyClosed,
          baselineClosed: l.baselineClosed,
          baselineDeliveredQty: l.baselineDeliveredQty != null ? Number(l.baselineDeliveredQty) : null,
          baselineDeliveredValue: Number(l.baselineDeliveredValue),
        },
        slipAgg
      );
      if (!stale) continue;
      // Không còn mã này trong đơn AMIS: dòng thừa vẫn cộng vào tổng G.Trị PO (Tổng quan/Báo cáo/KPI Admin) nên XOÁ hẳn nếu chưa có đợt giao nào;
      // nếu còn đợt giao (kể cả đợt cũ không tính) thì chỉ đóng để người rà soát.
      const events = await prisma.poDeliveryEvent.count({ where: { lineId: l.id } });
      // Dòng đã đánh dấu tồn hoặc có lịch sử huỷ thì giữ lại, xoá là mất dữ liệu.
      if (events === 0 && !l.isStock && !l._count?.cancellations) {
        await prisma.poTrackingLine.delete({ where: { id: l.id } });
        staleLinesClosed++;
        continue;
      }
      await prisma.poTrackingLine.update({
        where: { id: l.id },
        data: {
          manuallyClosed: true,
          manuallyClosedAt: new Date(),
          statusRaw: "Kết thúc",
          note: [l.note, "Mã hàng không còn trong đơn AMIS, chưa giao — tự đóng"].filter(Boolean).join(" | "),
        },
      });
      staleLinesClosed++;
    }
  }

  await reapplyCancellations(); // đồng bộ AMIS ghi đè số còn nợ, phải trừ lại phần đã huỷ
  await zeroSampleLineValues(); // chắc chắn hàng mẫu không mang giá trị (kể cả đợt giao từ file Excel / phiếu cũ)
  return { ordersScanned: orders.length, linesCreated, linesUpdated, linesMigrated, ambiguousGroups, staleLinesClosed };
}
