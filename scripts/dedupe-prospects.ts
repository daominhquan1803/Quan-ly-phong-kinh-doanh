/**
 * Xoá khách tiềm năng trùng trên app (anh Quân 25/12/2026): cùng MST (bỏ số 0 đầu) hoặc cùng tên chuẩn hoá khi không có MST.
 * Ai đạt mốc cao hơn thì giữ; ngang nhau thì Tùng giữ; còn lại xoá. Không chắc / đã thành khách hàng thì để nguyên và liệt kê.
 * Dòng xoá được sao lưu (JSON, gồm cả bước) và ghi vào lead_prospect_ignored để đồng bộ Sheet không tạo lại.
 *
 * Cách chạy (từ apps/worker, có DATABASE_URL):
 *   npx tsx --env-file=.env ../../scripts/dedupe-prospects.ts                     # chạy thử: chỉ in kế hoạch, KHÔNG ghi
 *   npx tsx --env-file=.env ../../scripts/dedupe-prospects.ts --apply              # sao lưu rồi xoá
 *   npx tsx --env-file=.env ../../scripts/dedupe-prospects.ts --restore <file.json>
 * Tuỳ chọn: --prefer-name "Ngô Thanh Tùng" (người giữ khi ngang nhau).
 */
import { prisma } from "@hoanggia/db";
import * as fs from "fs";
import { planDedupe, type DedupeRow } from "../apps/web/src/lib/prospect-dedupe";

const argv = process.argv;
const flag = (k: string) => argv.includes(k);
const opt = (k: string) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().trim();

const P_DATES = ["foundDate", "contactDate", "nextDate", "receivedAt", "waitUntil", "m1DoneAt", "m2DoneAt", "m3DoneAt", "m4DoneAt", "extendedAt", "createdAt", "updatedAt"];
const S_DATES = ["stepDate", "nextDate", "createdAt"];
const revive = <T extends Record<string, unknown>>(o: T, keys: string[]): T => {
  const c: Record<string, unknown> = { ...o };
  for (const k of keys) if (typeof c[k] === "string") c[k] = new Date(c[k] as string);
  return c as T;
};

async function main() {
  if (flag("--restore")) {
    const file = opt("--restore")!;
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as { prospects: Record<string, unknown>[]; steps: Record<string, unknown>[] };
    for (const p of saved.prospects) await prisma.leadProspect.create({ data: revive(p, P_DATES) as never });
    for (const s of saved.steps) await prisma.leadProspectStep.create({ data: revive(s, S_DATES) as never });
    await prisma.leadProspectIgnored.deleteMany({ where: { sourceKey: { in: saved.prospects.map((p) => p.sourceKey as string) } } });
    console.log(`Đã khôi phục ${saved.prospects.length} khách và ${saved.steps.length} bước từ ${file}`);
    return;
  }

  const users = await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true } });
  const preferName = fold(opt("--prefer-name") ?? "Ngô Thanh Tùng");
  const prefer = users.find((u) => fold(u.name) === preferName) ?? null;
  console.log(`Người giữ khi ngang nhau: ${prefer ? prefer.name : "KHÔNG TÌM THẤY — sẽ liệt kê mọi trường hợp ngang nhau"}`);

  const prospects = await prisma.leadProspect.findMany({ where: { appOwned: true }, include: { steps: { select: { stepDate: true }, orderBy: { stepDate: "desc" } } } });
  const customers = await prisma.customer.findMany({ where: { leadKey: { in: prospects.map((p) => p.sourceKey) } }, select: { id: true, leadKey: true } });
  const keyCustomerIds = new Set((await prisma.keyAccount.findMany({ where: { removedAt: null }, select: { customerId: true } })).map((k) => k.customerId));
  const custByKey = new Map(customers.map((c) => [c.leadKey!, c.id]));
  const names = new Map(users.map((u) => [u.id, u.name]));

  const rows: DedupeRow[] = prospects.map((p) => {
    const done = [p.m1DoneAt, p.m2DoneAt, p.m3DoneAt, p.m4DoneAt];
    const cust = p.customerId ?? custByKey.get(p.sourceKey) ?? null;
    return {
      id: p.id, sourceKey: p.sourceKey, companyName: p.companyName, taxCode: p.taxCode, assigneeId: p.assigneeId,
      assigneeName: names.get(p.assigneeId ?? "") ?? p.assigneeName, track: p.track,
      milestone: done.reduce((m, d, i) => (d ? i + 1 : m), 0), steps: p.steps.length, lastStepDate: iso(p.steps[0]?.stepDate ?? null),
      receivedAt: iso(p.receivedAt), protectedRow: !!cust || p.track === "KEY" || (cust ? keyCustomerIds.has(cust) : false),
    };
  });
  const { groups, uncertain } = planDedupe(rows, prefer?.id ?? null);

  const removeIds = new Set(groups.flatMap((g) => g.remove.map((r) => r.id)));
  console.log(`\nKhách trên app: ${rows.length}. Nhóm trùng xử lý được: ${groups.length}, dòng sẽ xoá: ${removeIds.size}. Nhóm để nguyên và cần hỏi: ${uncertain.length}.`);
  console.log("\n== Sẽ xoá (giữ → xoá) ==");
  for (const g of groups) console.log(`${g.key} | ${g.keep.companyName}: giữ ${g.keep.assigneeName} (mốc ${g.keep.milestone}, ${g.keep.steps} bước) [${g.why}] → xoá ${g.remove.map((r) => `${r.assigneeName ?? "-"} (mốc ${r.milestone}, ${r.steps} bước${r.track === "DUPLICATE" ? ", đã ẩn" : ""})`).join("; ")}`);
  console.log("\n== Để nguyên, cần hỏi ==");
  for (const u of uncertain) console.log(`${u.key} | ${u.reason} | ${u.rows.map((r) => `${r.companyName} [${r.assigneeName ?? "-"}, mốc ${r.milestone}, MST ${r.taxCode ?? "-"}, ${r.track}]`).join(" ; ")}`);

  const count = (excl: Set<string>) => {
    const m = new Map<string, number>();
    for (const r of rows) if (!excl.has(r.id) && r.track !== "DUPLICATE") m.set(r.assigneeName ?? "chưa giao", (m.get(r.assigneeName ?? "chưa giao") ?? 0) + 1);
    return [...m].sort().map(([k, v]) => `${k}: ${v}`).join(", ");
  };
  console.log(`\nSố khách hiện (không tính dòng đã ẩn) theo NVKD: ${count(new Set())}`);
  console.log(`Số khách sau khi xoá: ${count(removeIds)}`);

  if (!flag("--apply")) return console.log("\nChạy thử: chưa ghi gì. Thêm --apply để sao lưu rồi xoá.");
  if (!removeIds.size) return console.log("Không có gì để xoá.");

  const ids = [...removeIds];
  const rm = await prisma.leadProspect.findMany({ where: { id: { in: ids } } });
  const st = await prisma.leadProspectStep.findMany({ where: { prospectId: { in: ids } } });
  const file = `backup-dedupe-prospects-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  fs.writeFileSync(file, JSON.stringify({ prospects: rm, steps: st }));
  console.log(`\nĐã lưu sao lưu: ${file} (${rm.length} khách, ${st.length} bước)`);
  const keptOf = new Map(groups.flatMap((g) => g.remove.map((r) => [r.id, g.keep.id] as const)));
  await prisma.$transaction([
    ...rm.map((p) => prisma.leadProspectIgnored.upsert({ where: { sourceKey: p.sourceKey }, create: { sourceKey: p.sourceKey, reason: "Trùng khách, xoá 25/12/2026", keptId: keptOf.get(p.id) ?? null }, update: {} })),
    prisma.leadProspect.deleteMany({ where: { id: { in: ids } } }),
  ]);
  console.log(`Đã xoá ${rm.length} dòng (bước xoá theo). Số khách sau: ${count(removeIds)}`);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
