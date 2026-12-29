// Đọc Google Sheet "Thu tiền" của kế toán rồi ghi qua đúng luồng nhập file Tiền về. Tải bản .xlsx để parser đọc y như
// file tải tay (cùng sourceHash, nên khoản đã nhập bằng file không bị ghi lại).
// PAYMENT_SHEET_ID + PAYMENT_SHEET_FROM (yyyy-mm-dd, ngày mốc) bắt buộc: thiếu thì không chạy, tránh ghi lại tiền cũ.
// Đối chiếu: sheet là nguồn gốc của các khoản do chính nó đem về (không đụng khoản nhập tay / nhập file). Chỉ sửa diễn giải,
// tên khách thì cập nhật tại chỗ. Đổi số tiền/ngày/mã khách hoặc xoá dòng thì phải có người xác nhận mới gỡ khoản cũ.
import { prisma } from "@hoanggia/db";
import { parseDebtPaymentsExcel, type ParsedPaymentRow } from "@/lib/debt-payments-parser";
import { importPayments } from "@/lib/debt-payments-import";
import { deletePaymentAndRelease } from "@/lib/debt-reconcile";
import { parseExcelDate } from "@/lib/excel-parser";

export const PAYMENT_SHEET_BATCH_NAME = "Google Sheet tiền về";

// "2026-12-27" -> 0h giờ máy (new Date("2026-12-27") là 0h UTC, lệch 7 tiếng so với ngày đọc từ sheet).
function parseLocalDate(iso: string | undefined): Date | null {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? parseExcelDate(`${m[3]}/${m[2]}/${m[1]}`) : null;
}

export function paymentSheetConfig() {
  const id = process.env.PAYMENT_SHEET_ID;
  const from = parseLocalDate(process.env.PAYMENT_SHEET_FROM);
  return id && from ? { id, from } : null;
}

type TxKey = { customerCode: string | null; paymentDate: Date | null; amount: number };
const sameCustomer = (a: TxKey, b: TxKey) => a.customerCode === b.customerCode;
const sameDate = (a: TxKey, b: TxKey) => a.paymentDate?.getTime() === b.paymentDate?.getTime();
const sameAmount = (a: TxKey, b: TxKey) => Math.abs(a.amount - b.amount) <= 0.5;

/** So các khoản sheet đã đem về với nội dung sheet hiện tại. */
async function reconcile(rows: ParsedPaymentRow[]) {
  const stored = await prisma.debtPayment.findMany({
    where: { importBatch: { fileName: PAYMENT_SHEET_BATCH_NAME } },
    include: { allocations: { select: { matchMethod: true } } },
  });
  const onSheet = new Set(rows.map((r) => r.sourceHash));
  const gone = stored.filter((p) => !onSheet.has(p.sourceHash)).map((p) => ({ ...p, amount: Number(p.amount) }));
  if (gone.length === 0) return { edits: [], removals: [] };

  const known = new Set(
    (await prisma.debtPayment.findMany({ where: { sourceHash: { in: [...onSheet] } }, select: { sourceHash: true } })).map((p) => p.sourceHash)
  );
  const unused = rows.filter((r) => !known.has(r.sourceHash));
  const edits: { id: string; row: ParsedPaymentRow }[] = [];
  const removals: typeof gone = [];
  for (const p of gone) {
    const i = unused.findIndex((r) => sameCustomer(p, r) && sameDate(p, r) && sameAmount(p, r));
    if (i < 0) removals.push(p);
    else edits.push({ id: p.id, row: unused.splice(i, 1)[0] });
  }
  return { edits, removals };
}

type Options = { dryRun?: boolean; userId?: string; removeIds?: string[] };

async function run({ dryRun, userId, removeIds = [] }: Options) {
  const config = paymentSheetConfig();
  if (!config) throw new Error("Chưa cấu hình Google Sheet tiền về (mã sheet và ngày mốc)");

  const res = await fetch(`https://docs.google.com/spreadsheets/d/${config.id}/export?format=xlsx`, {
    signal: AbortSignal.timeout(60_000),
    redirect: "follow",
    cache: "no-store",
  });
  // Sheet bị tắt chia sẻ thì Google trả trang đăng nhập (HTML, vẫn 200).
  if (!res.ok || res.headers.get("content-type")?.includes("text/html")) {
    throw new Error("Không đọc được Google Sheet. Kiểm tra sheet còn chia sẻ bằng link.");
  }
  const { rows, errors } = parseDebtPaymentsExcel(Buffer.from(await res.arrayBuffer()));

  const undated = rows.filter((r) => !r.paymentDate).map((r) => ({ rowNumber: r.rowNumber, message: "Thiếu hoặc sai ngày tiền về" }));
  const admin = userId ?? (await prisma.user.findFirst({ where: { role: "ADMIN" }, orderBy: { createdAt: "asc" }, select: { id: true } }))?.id;
  if (!admin) throw new Error("Không có tài khoản quản trị để ghi nhận");

  const { edits, removals } = await reconcile(rows);
  const confirmed = new Set(dryRun ? [] : removeIds);
  const pending = removals.filter((p) => !confirmed.has(p.id));
  if (!dryRun) {
    for (const { id, row } of edits) {
      await prisma.debtPayment.update({
        where: { id },
        data: { rawDescription: row.rawDescription, customerName: row.customerName, note: row.note, sourceHash: row.sourceHash },
      });
    }
    for (const p of removals) if (confirmed.has(p.id)) await deletePaymentAndRelease(prisma, p.id);
  }

  // Dòng trùng 2/3 (khách, ngày, số tiền) với khoản đang chờ gỡ là bản đã sửa của nó: giữ lại, kẻo ghi 2 lần.
  const edited = new Set(edits.map((e) => e.row.sourceHash));
  const inRange = rows.filter((r) => r.paymentDate && r.paymentDate >= config.from && !edited.has(r.sourceHash));
  const isHeld = (r: ParsedPaymentRow) => pending.some((p) => [sameCustomer, sameDate, sameAmount].filter((same) => same(p, r)).length >= 2);
  const held = inRange.filter(isHeld);

  const result = await importPayments({
    rows: inRange.filter((r) => !isHeld(r)),
    errors: [...errors, ...undated],
    fileName: PAYMENT_SHEET_BATCH_NAME,
    userId: admin,
    dryRun,
    skipEmptyBatch: true,
  });
  const brief = (r: TxKey & { customerName: string | null }) => ({
    paymentDate: r.paymentDate,
    customerCode: r.customerCode,
    customerName: r.customerName,
    amount: r.amount,
  });
  return {
    ...result,
    updated: edits.map((e) => ({ rowNumber: e.row.rowNumber, ...brief(e.row) })),
    held: held.map((r) => ({ rowNumber: r.rowNumber, ...brief(r) })),
    // Gỡ khoản đã gán hoá đơn bằng tay hoặc đã bỏ qua thì mất phần xử lý tay đó.
    removals: pending.map((p) => ({ id: p.id, ...brief(p), manual: p.matchStatus === "IGNORED" || p.allocations.some((a) => a.matchMethod === "MANUAL") })),
  };
}

// Lịch và nút bấm có thể chạy cùng lúc: xếp hàng để lần sau thấy khoản lần trước đã ghi.
let queue: Promise<unknown> = Promise.resolve();
export function syncPaymentSheet(options: Options) {
  const next = queue.then(() => run(options));
  queue = next.catch(() => {});
  return next;
}
