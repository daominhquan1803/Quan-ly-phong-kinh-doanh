// Kiểm tra thông tin QC của mã hàng trong đơn nháp. Chỉ đọc app QC qua GET /api/external/qc-check.

export interface QcItem {
  code: string;
  found: boolean;
  status?: string;
  category?: string | null;
  name?: string;
  versionRequested?: number | null;
  versionCurrent?: number;
  description?: string | null;
  specRows?: { criterion: string; value: string; unit: string | null }[];
  hasChecklist?: boolean;
  hasPackaging?: boolean;
}

export type QcVerdict = "DAT" | "THIEU" | "KHONG_TIM_THAY" | "CHUA_XAC_DINH";
export interface QcResult { code: string; verdict: QcVerdict; missing: string[]; warnings: string[] }
export type QcConclusion = "ĐỦ THÔNG TIN" | "CHƯA ĐỦ" | "CHƯA THỂ KẾT LUẬN";

const MATERIALS = ["PVC", "PE", "PP"];
const materialsIn = (s: string) => new Set(MATERIALS.filter((m) => new RegExp(`(^|[^A-Za-z])${m}([^A-Za-z]|$)`, "i").test(s)));
const isMoistureBead = (name: string) => /chống ẩm|hút ẩm/i.test(name);
const numbersIn = (s: string) => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", "."));

/** item = null/undefined khi app QC lỗi hoặc không trả mã này; item.found=false khi QC không có mã. */
export function gradeItem(code: string, item: QcItem | null | undefined): QcResult {
  if (!item) return { code, verdict: "CHUA_XAC_DINH", missing: [], warnings: [] };
  if (!item.found) return { code, verdict: "KHONG_TIM_THAY", missing: [], warnings: [] };

  const missing: string[] = [];
  const rows = item.specRows ?? [];
  const specText = [item.description ?? "", ...rows.map((r) => `${r.criterion} ${r.value}`)].join(" ");
  if (item.status !== "ACTIVE") missing.push("Trạng thái (chưa Đang hoạt động)");
  if (!item.category) missing.push("Loại sản phẩm");
  if (!item.description?.trim()) missing.push("Mô tả");
  if (isMoistureBead(item.name ?? "")) {
    if (!rows.some((r) => /định lượng/i.test(r.criterion))) missing.push("Định lượng");
  } else if (rows.length === 0) {
    missing.push("Thông số kích thước");
  }
  if (!item.hasChecklist) missing.push("Các mục cần QC");
  if (!item.hasPackaging) missing.push("Hướng dẫn đóng gói");

  // Cảnh báo (không làm mã trượt): lệch chất liệu / kích thước giữa tên mã và thông số.
  const warnings: string[] = [];
  const name = item.name ?? "";
  const nameMat = materialsIn(name);
  const specMat = materialsIn(specText);
  if (nameMat.size && specMat.size && ![...nameMat].some((m) => specMat.has(m))) {
    warnings.push(`${code}: tên ghi ${[...nameMat].join("/")} nhưng thông số ghi ${[...specMat].join("/")}`);
  }
  const dim = name.match(/\d+(?:[.,]\d+)?(?:\s*[x×*]\s*\d+(?:[.,]\d+)?){1,2}/i);
  if (dim && rows.length) {
    const specNums = new Set(numbersIn(specText));
    if (numbersIn(dim[0]).some((n) => !specNums.has(n))) {
      warnings.push(`${code}: kích thước trong tên (${dim[0].replace(/\s+/g, "")}) không thấy khớp trong thông số`);
    }
  }
  if (item.versionRequested != null && item.versionRequested !== item.versionCurrent) {
    warnings.push(`${code}: đơn dùng phiên bản ${item.versionRequested}, QC đang là ${item.versionCurrent}`);
  }
  return { code, verdict: missing.length ? "THIEU" : "DAT", missing, warnings };
}

/** Có mã thiếu trường → CHƯA ĐỦ (việc NVKD làm được ngay); còn lại có mã chưa rõ → CHƯA THỂ KẾT LUẬN. */
export function conclude(results: QcResult[]): QcConclusion {
  if (results.some((r) => r.verdict === "THIEU")) return "CHƯA ĐỦ";
  if (results.length === 0 || results.some((r) => r.verdict !== "DAT")) return "CHƯA THỂ KẾT LUẬN";
  return "ĐỦ THÔNG TIN";
}

/** Hash nội dung kết quả: đổi mã trong đơn hoặc kết quả từng mã thì hash đổi → gửi lại. */
export function resultsHash(results: QcResult[]): string {
  const key = results.map((r) => `${r.code}|${r.verdict}|${r.missing.join(",")}`).sort().join("\n");
  // FNV-1a 2 vòng (không dùng node:crypto vì gói này cũng nằm trong bundle web); chỉ để phát hiện thay đổi, không cần mật mã.
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < key.length; i++) {
    a = Math.imul(a ^ key.charCodeAt(i), 0x01000193);
    b = Math.imul(b + key.charCodeAt(i), 0x85ebca6b) ^ (b >>> 13);
  }
  return `${(a >>> 0).toString(16).padStart(8, "0")}${(b >>> 0).toString(16).padStart(8, "0")}${key.length.toString(16)}`;
}

const line = (r: QcResult) =>
  `- ${r.code}: ${r.verdict === "DAT" ? "Đạt" : r.verdict === "THIEU" ? `Thiếu: ${r.missing.join(", ")}` : r.verdict === "KHONG_TIM_THAY" ? "Không tìm thấy" : "Chưa xác định"}`;

/** Tin Zalo theo mẫu — KHÔNG chứa giá/công nợ. extraNotes: ghi chú thêm (vd NVKD chưa liên kết bot). */
export function buildQcMessage(order: { orderNo: string; customer: string }, results: QcResult[], extraNotes: string[] = []): string {
  const ok = results.filter((r) => r.verdict === "DAT").length;
  const notes = [...results.flatMap((r) => r.warnings), ...extraNotes];
  return [
    `🔎 Kiểm tra thông tin QC — Đơn ${order.orderNo}`,
    `Khách hàng: ${order.customer}`,
    `Kết luận: ${conclude(results)}`,
    ...results.map(line),
    `Tổng số mã: ${results.length} | Đạt: ${ok} | Chưa đạt/chưa xác định: ${results.length - ok}`,
    `Ghi chú: ${notes.length ? notes.join("; ") : "Không có"}`,
  ].join("\n");
}

/** Cắt tin dài theo dòng cho vừa giới hạn Zalo (2000 ký tự). */
export function splitText(text: string, max = 1800): string[] {
  const parts: string[] = [];
  let cur = "";
  for (const l of text.split("\n")) {
    if (cur && cur.length + l.length + 1 > max) { parts.push(cur); cur = ""; }
    cur += (cur ? "\n" : "") + l.slice(0, max);
  }
  if (cur) parts.push(cur);
  return parts;
}

/** Gọi API chỉ đọc của app QC. Trả null nếu chưa cấu hình hoặc app QC lỗi (→ CHƯA XÁC ĐỊNH). */
export async function fetchQcItems(codes: string[]): Promise<Map<string, QcItem> | null> {
  const base = process.env.QC_API_URL?.replace(/\/$/, "");
  const token = process.env.QC_API_TOKEN;
  if (!base || !token) return null;
  const map = new Map<string, QcItem>();
  try {
    for (let i = 0; i < codes.length; i += 100) {
      const res = await fetch(`${base}/api/external/qc-check?codes=${encodeURIComponent(codes.slice(i, i + 100).join(","))}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) return null;
      for (const it of ((await res.json()) as { items: QcItem[] }).items) map.set(it.code, it);
    }
    return map;
  } catch {
    return null;
  }
}

export function gradeOrder(codes: string[], items: Map<string, QcItem> | null): QcResult[] {
  return codes.map((c) => gradeItem(c, items?.get(c)));
}
