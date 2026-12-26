// Tab Cảnh báo (Tổng quan): kiểu dữ liệu + gom theo nhân viên. Không import server — client dùng được.

export const WARNING_KINDS = [
  { key: "risk", label: "Khách có khả năng mất", urgent: true },
  { key: "care", label: "Khách quá hạn chăm sóc", urgent: true },
  { key: "prospect", label: "Khách tiềm năng quá hạn", urgent: true },
  { key: "debt", label: "Công nợ quá hạn / trượt thu", urgent: true },
  { key: "task", label: "Việc giao quá hạn", urgent: true },
  { key: "defect", label: "Hàng lỗi chưa phản hồi", urgent: false },
] as const;

export type WarningKind = (typeof WARNING_KINDS)[number]["key"];

export interface Warning {
  userId: string | null;
  kind: WarningKind;
  text: string;
  href: string;
  /** Lớn hơn = nặng hơn, xếp trước trong cùng loại. */
  weight: number;
}

export interface WarningUser {
  id: string;
  name: string;
  role: string;
  zaloLinked: boolean;
}

export interface WarningCard {
  userId: string | null;
  name: string;
  zaloLinked: boolean;
  total: number;
  urgent: number;
  groups: { kind: WarningKind; items: Warning[] }[];
  message: string;
}

const MESSAGE_ITEMS = 3;

export function buildMessage(name: string, groups: WarningCard["groups"]): string {
  const blocks = groups.map((g) => {
    const label = WARNING_KINDS.find((k) => k.key === g.kind)!.label;
    const lines = g.items.slice(0, MESSAGE_ITEMS).map((i) => `- ${i.text}`);
    if (g.items.length > MESSAGE_ITEMS) lines.push(`- và ${g.items.length - MESSAGE_ITEMS} mục nữa`);
    return `${label} (${g.items.length}):\n${lines.join("\n")}`;
  });
  return `${name} ơi, các việc cần xử lý:\n${blocks.join("\n")}\nXem chi tiết ở tab Cảnh báo trên app.`;
}

/** Gom theo người. Ai nhiều việc gấp xếp trước; việc chưa gán ai nằm cuối. `ok` = NVKD không có cảnh báo. */
export function groupWarnings(warnings: Warning[], users: WarningUser[]): { cards: WarningCard[]; ok: string[] } {
  const userById = new Map(users.map((u) => [u.id, u]));
  const byUser = new Map<string | null, Warning[]>();
  for (const w of warnings) {
    const id = w.userId && userById.has(w.userId) ? w.userId : null;
    byUser.set(id, [...(byUser.get(id) ?? []), w]);
  }
  const cards = [...byUser].map(([userId, list]): WarningCard => {
    const user = userId ? userById.get(userId)! : null;
    const name = user?.name ?? "Chưa gán người";
    const groups = WARNING_KINDS.map((k) => ({
      kind: k.key,
      items: list.filter((w) => w.kind === k.key).sort((a, b) => b.weight - a.weight),
    })).filter((g) => g.items.length > 0);
    const urgent = list.filter((w) => WARNING_KINDS.find((k) => k.key === w.kind)!.urgent).length;
    return { userId, name, zaloLinked: !!user?.zaloLinked, total: list.length, urgent, groups, message: buildMessage(name, groups) };
  });
  cards.sort((a, b) => Number(!a.userId) - Number(!b.userId) || b.urgent - a.urgent || b.total - a.total);
  const ok = users.filter((u) => u.role === "SALES" && !byUser.has(u.id)).map((u) => u.name);
  return { cards, ok };
}
