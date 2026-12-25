/** Phần thuần của việc gộp mốc khách tiềm năng (không đụng DB). */
export interface PlanInput {
  assigneeId: string;
  companyName: string;
  current: number | null;
  dueAt: string | null;
}
export interface GroupPlan {
  key: string;
  assigneeId: string;
  milestone: number;
  dueDay: string;
  companies: string[];
}

/** Chỉ mốc đang chờ (đầu tiên chưa đạt) của khách còn theo dõi, hạn trong `horizonDays` ngày tới (kể cả đã quá hạn), gộp theo (người, mốc, ngày hạn). */
export function planGroups(rows: PlanInput[], today: string, horizonDays = 7): GroupPlan[] {
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) + horizonDays * 86_400_000).toISOString().slice(0, 10);
  const map = new Map<string, GroupPlan>();
  for (const r of rows) {
    if (!r.current || !r.dueAt || r.dueAt > limit) continue;
    const key = `prospect-m${r.current}-${r.assigneeId}-${r.dueAt}`;
    const g = map.get(key) ?? { key, assigneeId: r.assigneeId, milestone: r.current, dueDay: r.dueAt, companies: [] };
    g.companies.push(r.companyName);
    map.set(key, g);
  }
  return [...map.values()];
}

