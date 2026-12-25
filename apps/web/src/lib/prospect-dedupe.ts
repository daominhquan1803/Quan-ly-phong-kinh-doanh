/**
 * Gộp khách tiềm năng trùng (anh Quân 25/12/2026): cùng MST (bỏ số 0 đầu) hoặc, khi không có MST, cùng tên chuẩn hoá.
 * Ai đạt mốc cao hơn thì giữ; ngang nhau thì người ưu tiên (Tùng) giữ; còn lại xoá. Phần thuần, không đụng DB.
 */
import { companyKey } from "./lead-care";

export interface DedupeRow {
  id: string;
  sourceKey: string;
  companyName: string;
  taxCode: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  track: string;
  /** Mốc cao nhất đã đạt (0–4). */
  milestone: number;
  steps: number;
  lastStepDate: string | null;
  receivedAt: string | null;
  /** Đã nạp thành khách hàng / khách trọng điểm: không xoá. */
  protectedRow: boolean;
}

export interface DedupeGroup {
  key: string;
  keep: DedupeRow;
  remove: DedupeRow[];
  why: string;
}
export interface Uncertain {
  key: string;
  reason: string;
  rows: DedupeRow[];
}

/** MST chuẩn hoá: chỉ chữ số, bỏ số 0 đầu; dưới 8 chữ số coi như không có MST. */
export function taxKey(t: string | null | undefined): string | null {
  const d = (t ?? "").replace(/\D+/g, "").replace(/^0+/, "");
  return d.length >= 8 ? d : null;
}

/** Khoá tên: bỏ phần trong ngoặc và "Cty" (viết tắt hay gặp), rồi dùng companyKey (bỏ dấu, loại hình công ty). */
export const nameKey = (n: string) => companyKey(n.replace(/\([^)]*\)/g, " ").replace(/\bcty\b/gi, " "));

const richness = (a: DedupeRow, b: DedupeRow) =>
  b.steps - a.steps || (b.lastStepDate ?? "").localeCompare(a.lastStepDate ?? "") || (a.receivedAt ?? "9").localeCompare(b.receivedAt ?? "9") || a.id.localeCompare(b.id);

export function planDedupe(rows: DedupeRow[], preferAssigneeId: string | null): { groups: DedupeGroup[]; uncertain: Uncertain[] } {
  const groups: DedupeGroup[] = [];
  const uncertain: Uncertain[] = [];
  const byTax = new Map<string, DedupeRow[]>();
  const noTax: DedupeRow[] = [];
  for (const r of rows) {
    const t = taxKey(r.taxCode);
    if (t) byTax.set(t, [...(byTax.get(t) ?? []), r]);
    else noTax.push(r);
  }
  const taxedNames = new Set([...byTax.values()].flat().map((r) => nameKey(r.companyName)).filter(Boolean));
  const byName = new Map<string, DedupeRow[]>();
  for (const r of noTax) {
    const k = nameKey(r.companyName);
    if (!k) continue;
    if (taxedNames.has(k)) {
      uncertain.push({ key: `tên:${k}`, reason: "không có MST nhưng cùng tên với khách có MST: chưa chắc cùng công ty", rows: [r, ...[...byTax.values()].flat().filter((x) => nameKey(x.companyName) === k)] });
      continue;
    }
    byName.set(k, [...(byName.get(k) ?? []), r]);
  }
  const all: [string, DedupeRow[]][] = [...[...byTax].map(([k, v]) => [`mst:${k}`, v] as [string, DedupeRow[]]), ...[...byName].map(([k, v]) => [`tên:${k}`, v] as [string, DedupeRow[]])];
  for (const [key, g] of all) {
    if (g.length < 2) continue;
    const cands = g.filter((r) => r.track !== "DUPLICATE");
    if (!cands.length) {
      uncertain.push({ key, reason: "mọi dòng đã bị ẩn (DUPLICATE), không có dòng để giữ", rows: g });
      continue;
    }
    const top = Math.max(...cands.map((r) => r.milestone));
    const tied = cands.filter((r) => r.milestone === top);
    let keep: DedupeRow | null = null;
    let why = "";
    if (tied.length === 1) {
      keep = tied[0];
      why = `mốc ${top} cao nhất`;
    } else if (new Set(tied.map((r) => r.assigneeId)).size === 1) {
      keep = [...tied].sort(richness)[0];
      why = "cùng người, giữ dòng nhiều lịch sử hơn";
    } else {
      const pref = tied.filter((r) => preferAssigneeId && r.assigneeId === preferAssigneeId);
      if (pref.length) {
        keep = [...pref].sort(richness)[0];
        why = `ngang mốc ${top}, người ưu tiên giữ`;
      }
    }
    if (!keep) {
      uncertain.push({ key, reason: `ngang mốc ${top} giữa nhiều người, không có người ưu tiên`, rows: g });
      continue;
    }
    const remove = g.filter((r) => r.id !== keep!.id);
    if (remove.some((r) => r.protectedRow)) {
      uncertain.push({ key, reason: "dòng sẽ xoá đã nạp thành khách hàng / khách trọng điểm: cần hỏi", rows: g });
      continue;
    }
    groups.push({ key, keep, remove, why });
  }
  return { groups, uncertain };
}
