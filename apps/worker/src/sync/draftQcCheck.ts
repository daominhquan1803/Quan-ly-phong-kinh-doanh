import { Prisma, prisma, getManagedAmisEmployeeCodes, fetchQcItems, gradeOrder, conclude, resultsHash, buildQcMessage, splitText } from "@hoanggia/db";
import { logger } from "../logger";
import { isZaloConfigured, sendZaloText } from "../zalo";
import { fetchSaleOrdersPage, getAmisToken, type AmisSaleOrder } from "./amis";

const SCAN_DAYS = 30; // ponytail: chỉ quét đơn nháp sửa trong 30 ngày gần nhất; đơn nháp nằm im lâu hơn sẽ không được kiểm.
const MAX_PAGES = 20;

const isDraft = (o: AmisSaleOrder) => !o.is_deleted && (o.revenue_status ?? "").trim().toLowerCase() === "bản nháp";

async function sendAll(chatId: string, text: string): Promise<boolean> {
  for (const part of splitText(text)) {
    const r = await sendZaloText(chatId, part);
    if (!r.ok) { logger.warn(`Gửi Zalo kiểm tra QC lỗi: ${r.error}`); return false; }
  }
  return true;
}

/** Mỗi 15 phút (cùng khung quét nhanh): kiểm tra QC các đơn AMIS "Bản nháp", chỉ gửi Zalo khi mã/kết quả đổi. Mặc định TẮT. */
export async function runDraftQcCheck(): Promise<void> {
  const setting = await prisma.qcCheckSetting.findUnique({ where: { id: "main" } });
  if (!setting?.enabled) return;
  const appId = process.env.AMIS_APP_ID, secret = process.env.AMIS_CLIENT_SECRET;
  if (!appId || !secret) return;

  const managed = await getManagedAmisEmployeeCodes();
  const token = await getAmisToken(appId, secret);
  const since = Date.now() - SCAN_DAYS * 86400_000;
  const drafts: AmisSaleOrder[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const orders = await fetchSaleOrdersPage(token, appId, page, 100);
    drafts.push(...orders.filter((o) => isDraft(o) && o.employee_code && managed.has(o.employee_code)));
    if (orders.length < 100 || new Date(orders[orders.length - 1].modified_date).getTime() < since) break;
  }

  const codesOf = (o: AmisSaleOrder) => [...new Set((o.sale_order_product_mappings ?? []).map((m) => m.product_code?.trim()).filter((c): c is string => !!c))];
  const live = drafts.filter((o) => codesOf(o).length > 0);

  // Đơn không còn là nháp (đã ghi/huỷ) thì bỏ khỏi danh sách.
  await prisma.draftOrderQcCheck.deleteMany({ where: { amisOrderId: { notIn: live.map((o) => o.id) } } });
  if (live.length === 0) return;

  const items = await fetchQcItems([...new Set(live.flatMap(codesOf))]);
  if (!items) { logger.warn("Kiểm tra QC đơn nháp: app QC chưa cấu hình hoặc lỗi — bỏ qua lượt này"); return; }

  const owner = setting.ownerUserId ? await prisma.user.findUnique({ where: { id: setting.ownerUserId }, select: { name: true, zaloChatId: true } }) : null;
  const canSend = isZaloConfigured();

  for (const o of live) {
    const codes = codesOf(o);
    const results = gradeOrder(codes, items);
    const hash = resultsHash(results);
    const existing = await prisma.draftOrderQcCheck.findUnique({ where: { amisOrderId: o.id }, select: { hash: true } });
    const unchanged = existing?.hash === hash;

    let sentOk = false;
    if (!unchanged && canSend) {
      const nvkd = await prisma.user.findFirst({ where: { amisEmployeeCode: o.employee_code, active: true }, select: { name: true, zaloChatId: true } });
      const order = { orderNo: o.sale_order_no, customer: o.account_name || "(Không rõ khách hàng)" };
      const notes: string[] = [];
      if (!nvkd?.zaloChatId) notes.push(`NVKD ${nvkd?.name ?? o.employee_code} chưa liên kết Zalo bot, chưa nhận được tin này`);
      if (setting.dryRun) notes.push("CHẠY THỬ: chỉ gửi riêng anh");

      const toNvkd = !setting.dryRun && nvkd?.zaloChatId && nvkd.zaloChatId !== owner?.zaloChatId ? await sendAll(nvkd.zaloChatId, buildQcMessage(order, results)) : false;
      const toOwner = owner?.zaloChatId ? await sendAll(owner.zaloChatId, buildQcMessage(order, results, notes)) : false;
      sentOk = toOwner || toNvkd;
      if (!owner?.zaloChatId) logger.warn("Kiểm tra QC đơn nháp: chưa có tài khoản nhận tin của anh Quân (bật công tắc từ tài khoản đã liên kết Zalo)");
    }

    const data = {
      orderNo: o.sale_order_no, customerName: o.account_name || "(Không rõ khách hàng)", employeeCode: o.employee_code, codes,
      conclusion: conclude(results), results: results as unknown as Prisma.InputJsonValue, checkedAt: new Date(),
      // Gửi lỗi thì giữ hash cũ để lượt sau thử lại.
      hash: unchanged || sentOk || !canSend ? hash : existing?.hash ?? "",
      ...(sentOk ? { lastSentAt: new Date() } : {}),
    };
    await prisma.draftOrderQcCheck.upsert({ where: { amisOrderId: o.id }, create: { amisOrderId: o.id, ...data }, update: data });
  }
}
