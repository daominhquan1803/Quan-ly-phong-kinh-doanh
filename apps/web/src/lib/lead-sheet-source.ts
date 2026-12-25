/**
 * Lấy file xlsx của Google Sheet "Theo dõi khách tiềm năng".
 * Đường riêng tư (ưu tiên): gọi Apps Script của sheet (action "export") kèm khoá bí mật, sheet không cần chia sẻ công khai.
 * Đường công khai (dự phòng): link export xlsx, cần sheet bật "Bất kỳ ai có link đều xem được".
 * Khoá không nằm trong repo: đặt LEAD_SHEET_EXPORT_URL và LEAD_SHEET_EXPORT_TOKEN trong biến môi trường trên máy chủ.
 */
export interface LeadSheetSourceConfig {
  sheetId: string;
  exportUrl?: string;
  exportToken?: string;
  /** true = nếu đường riêng tư lỗi thì thử lại bằng link công khai (mặc định true). */
  publicFallback?: boolean;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class LeadSheetSourceError extends Error {}

async function fetchPrivate(cfg: LeadSheetSourceConfig, fetchImpl: FetchLike): Promise<Buffer> {
  const res = await fetchImpl(cfg.exportUrl!, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: JSON.stringify({ action: "export", token: cfg.exportToken }),
    signal: AbortSignal.timeout(120_000),
    redirect: "follow",
  });
  const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; xlsxBase64?: string } | null;
  if (!res.ok || !json?.ok || !json.xlsxBase64) {
    throw new LeadSheetSourceError(`Apps Script không trả file (HTTP ${res.status}${json?.error ? `, ${json.error}` : ""})`);
  }
  const buf = Buffer.from(json.xlsxBase64, "base64");
  // File xlsx là một gói zip, luôn bắt đầu bằng "PK".
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new LeadSheetSourceError("Apps Script trả dữ liệu không phải file xlsx");
  return buf;
}

async function fetchPublic(cfg: LeadSheetSourceConfig, fetchImpl: FetchLike): Promise<Buffer> {
  const res = await fetchImpl(`https://docs.google.com/spreadsheets/d/${cfg.sheetId}/export?format=xlsx`, { signal: AbortSignal.timeout(120_000), redirect: "follow" });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || type.includes("text/html")) {
    throw new LeadSheetSourceError(`Không đọc được Google Sheet (HTTP ${res.status}) — sheet cần bật chia sẻ "Bất kỳ ai có link đều xem được" (quyền Người xem), hoặc cấu hình LEAD_SHEET_EXPORT_URL/LEAD_SHEET_EXPORT_TOKEN.`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function fetchLeadSheetXlsx(cfg: LeadSheetSourceConfig, fetchImpl: FetchLike = fetch): Promise<Buffer> {
  if (cfg.exportUrl && cfg.exportToken) {
    try {
      return await fetchPrivate(cfg, fetchImpl);
    } catch (err) {
      if (cfg.publicFallback === false) throw err;
      console.warn(`Đọc Sheet qua Apps Script lỗi, thử link công khai: ${err instanceof Error ? err.message : err}`);
    }
  }
  return fetchPublic(cfg, fetchImpl);
}
