"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { HeadItem, HeadKpi } from "@/lib/head-kpi";

const thisMonth = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
const card = "glass-card border border-white/10 p-4";

function Items({ items }: { items: HeadItem[] }) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {items.map((i) => (
          <tr key={i.key} className="border-t border-white/10 align-top">
            <td className="py-2 pr-3">
              <div className="text-white">{i.label}</div>
              <div className="text-xs text-gray-400">{i.detail}</div>
            </td>
            <td className="py-2 text-right whitespace-nowrap font-semibold text-white">
              {i.score}
              <span className="text-xs text-gray-400"> / {i.max}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function HeadKpiPage() {
  const [month, setMonth] = useState(thisMonth());
  const { data, isLoading, error } = useQuery({
    queryKey: ["kpi-head", month],
    queryFn: async (): Promise<{ kpi: HeadKpi | null; locked: boolean }> => {
      const res = await fetch(`/api/kpi-head?month=${month}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Có lỗi xảy ra");
      return json;
    },
  });
  const kpi = data?.kpi;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2.5 print:hidden">
        <input
          type="month"
          aria-label="Tháng"
          className="text-sm bg-card text-ink rounded-xl border border-white/10 py-1.5 px-2.5"
          value={month}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
        />
        <button type="button" onClick={() => window.print()} className="text-sm rounded-xl border border-white/10 py-1.5 px-3 text-white">
          In / lưu PDF
        </button>
      </div>
      {isLoading && <p className="text-sm text-gray-400">Đang tính…</p>}
      {error && <p className="text-sm text-red-400">{(error as Error).message}</p>}
      {data && !kpi && <p className="text-sm text-gray-400">Chưa có tài khoản trưởng phòng (quản trị toàn quyền, có mã AMIS, tính vào doanh số).</p>}
      {kpi && (
        <>
          <section className={card}>
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
              <h2 className="font-semibold text-white">
                {kpi.headName} · tháng {kpi.month}/{kpi.year} {data.locked ? "(đã chốt)" : "(tạm tính)"}
              </h2>
              <div className="text-lg font-bold text-white">
                {kpi.total}đ · {kpi.gradeLabel}
              </div>
            </div>
            <Items items={kpi.items} />
          </section>

          <section className={card}>
            <h2 className="font-semibold text-white mb-2">Rủi ro cần báo cáo</h2>
            <ul className="text-sm text-gray-300 list-disc pl-5">
              <li>Khách hạng A đang trễ chăm sóc: {kpi.risks.overdueCareA}</li>
              <li>Nợ quá hạn của phòng: {kpi.risks.overdueDebtPct === null ? "—" : `${kpi.risks.overdueDebtPct}%`}</li>
              <li>Biên bản hàng lỗi trong tháng: {kpi.risks.defects}</li>
            </ul>
          </section>

          <section className={card}>
            <h2 className="font-semibold text-white mb-2">KPI nhân viên kinh doanh</h2>
            <table className="w-full text-sm">
              <tbody>
                {kpi.staff.map((s) => (
                  <tr key={s.name} className="border-t border-white/10">
                    <td className="py-1.5 text-white">{s.name}</td>
                    <td className="py-1.5 text-right text-white">
                      {s.total}đ · {s.grade}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            {kpi.weeks.map((w) => (
              <section key={w.weekIndex} className={card}>
                <div className="flex justify-between gap-2 mb-2">
                  <h2 className="font-semibold text-white">{w.label}</h2>
                  <span className="text-sm text-white">{w.started ? `${w.score}đ → ${w.weekPoint} điểm tuần` : "Chưa bắt đầu"}</span>
                </div>
                {w.started && <Items items={w.items} />}
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
