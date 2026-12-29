import { logger } from "../logger";

const WEB_INTERNAL_URL = process.env.WEB_INTERNAL_URL || "http://web:3000";

/** Đọc Google Sheet tiền về của kế toán. Việc đọc + ghi nằm ở web (lib/payment-sheet.ts) — worker chỉ đặt lịch. */
export async function runPaymentSheetSync(): Promise<void> {
  const token = process.env.INTERNAL_SYNC_TOKEN;
  if (!token) {
    logger.warn("Thiếu INTERNAL_SYNC_TOKEN — bỏ qua đồng bộ Google Sheet tiền về.");
    return;
  }
  const res = await fetch(`${WEB_INTERNAL_URL}/api/internal/payment-sheet-sync`, {
    method: "POST",
    headers: { "x-internal-token": token },
    signal: AbortSignal.timeout(180_000),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string; newRows?: unknown[]; errorCount?: number; fuzzyDuplicates?: unknown[]; updated?: unknown[]; removals?: unknown[] };
  if (!res.ok) throw new Error(json.error ?? `payment-sheet-sync trả về ${res.status}`);
  logger.info(`Đồng bộ tiền về: ${json.newRows?.length ?? 0} khoản mới, ${json.fuzzyDuplicates?.length ?? 0} nghi trùng, ${json.errorCount ?? 0} dòng lỗi, ${json.updated?.length ?? 0} khoản sửa nội dung, ${json.removals?.length ?? 0} khoản chờ xác nhận gỡ.`);
}
