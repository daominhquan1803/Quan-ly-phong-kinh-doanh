// Kế hoạch thu tuần + phân loại tiền về trong tháng (trang Công nợ > Kế hoạch thu).
//
// Mỗi hoá đơn thuộc kế hoạch có "tuần hẹn" P và số tiền A = giá trị CÒN LẠI chưa thu tại đầu tháng (originalAmount trừ số đã thu trước tháng).
// Kế hoạch từng tuần được CUỐN CHIẾU (anh Quân chốt 14/11/2026):
//  - Tuần N < P : hoá đơn chưa vào kế hoạch tuần N. Tiền về ở tuần N là "VỀ SỚM": hiện ở ô tuần N (tuần tiền về).
//  - Tuần N = P : kế hoạch = A trừ phần đã về sớm (tiền về trước tuần P).
//  - Tuần N > P : kế hoạch = phần còn thiếu sau khi hết tuần N-1 (A trừ mọi khoản đã về đến hết tuần N-1) — khoản TRƯỢT được đẩy sang
//                 tuần sau, tuần nào chưa thu xong thì tiếp tục đẩy. Chỉ đẩy sang tuần đã bắt đầu (tuần chưa tới chưa biết có trượt hay không).
//  - Thực hiện tuần N = tiền về ở tuần N của các hoá đơn có P <= N (đúng hẹn hoặc thu bù khoản trượt).
//  - Ngoài kế hoạch   = tiền về ở tuần N của hoá đơn không thuộc kế hoạch tháng này.
// Số CẢ THÁNG không cuốn chiếu: kế hoạch = tổng A (kế hoạch gốc), đã thu = thực hiện + về sớm của mọi tuần.
//
// Hoá đơn thu trong tháng mà chưa hẹn trong tháng:
//  - hẹn tháng trước mà trượt, về tháng này     -> vào kế hoạch đúng tuần tiền về (tính là thu đúng kế hoạch);
//  - chưa có ngày hẹn (khách trả trước hạn nên NVKD chưa kịp điền) -> lấy NGÀY HẠN NỢ làm ngày kế hoạch: hạn trong tháng thì
//    vào tuần của hạn nợ (tiền về trước đó là "về sớm"), hạn trước tháng thì như hẹn trượt, hạn sau tháng hoặc không có hạn thì
//    ngoài kế hoạch;
//  - hẹn sang tháng sau                            -> ngoài kế hoạch.
// Chỉ tính tiền về có ngày nằm trong tháng đang xem.
//
// Từ kế hoạch 12/2026 (anh Quân chốt 03/12/2026): hoá đơn hẹn tháng trước còn nợ đầu tháng, NVKD chưa chỉnh ngày, tự vào kế
// hoạch TUẦN 1 (thay luật "đúng tuần tiền về" ở trên), chưa thu thì cuốn chiếu tiếp. Các tháng trước giữ nguyên số cũ.
const AUTO_SLIP_FROM = new Date(2026, 11, 1);

export interface WeekBucket {
  weekIndex: number;
  start: Date;
  end: Date;
}

export interface InvoiceForPlan {
  id?: string;
  originalAmount: number;
  /** Tổng đã thu của hoá đơn (DebtInvoice.paidAmount). Phần đã thu TRƯỚC tháng = paidAmount trừ các khoản về từ đầu tháng; kế hoạch chỉ tính phần còn lại. */
  paidAmount?: number;
  expectedPaymentDate: Date | null;
  dueDate: Date | null;
  allocations: { amount: number; paymentDate: Date | null }[];
}

/** Một hoá đơn nằm trong kế hoạch của 1 tuần — tổng `amount` của các dòng = `planned` của tuần (để bảng kê cộng ra đúng số trên thẻ). */
export interface WeekPlanLine {
  id: string | undefined;
  /** planned = hẹn đúng tuần này; carried = trượt từ tuần trước đẩy sang. */
  kind: "planned" | "carried";
  /** Số tuần (1-5) mà hoá đơn được hẹn. */
  fromWeek: number;
  /** Phần của hoá đơn nằm trong kế hoạch tuần này (đã trừ phần về sớm với dòng planned). */
  amount: number;
  /** Chỉ dòng planned: phần đã về sớm ở các tuần trước (đã trừ khỏi amount). */
  earlyDeducted: number;
}

export interface WeekPlanResult {
  weekIndex: number;
  lines: WeekPlanLine[];
  /** Kế hoạch thu của tuần sau khi cuốn chiếu = plannedOriginal − earlyDeducted + carried. */
  planned: number;
  /** Kế hoạch gốc: các hoá đơn hẹn thu đúng tuần này. */
  plannedOriginal: number;
  /** Phần của kế hoạch gốc tuần này đã về sớm ở các tuần trước (được trừ khỏi kế hoạch tuần này). */
  earlyDeducted: number;
  /** Khoản trượt từ các tuần trước đẩy sang tuần này. */
  carried: number;
  /** Thực hiện: tiền về tuần này của hoá đơn hẹn tuần này hoặc các tuần trước. */
  collected: number;
  /** Về sớm: tiền về tuần này của hoá đơn hẹn các tuần SAU. */
  early: number;
  outsidePlan: number;
}

/** Số đã thu của hoá đơn TRƯỚC `monthStart`: tổng đã thu trừ các khoản về từ đầu tháng trở đi (hoặc không rõ ngày); không có `paidAmount` thì coi là 0. */
function paidBeforeMonth(inv: InvoiceForPlan, monthStart: Date): number {
  if (!inv.paidAmount) return 0;
  const sinceMonth = inv.allocations.reduce((s, a) => (!a.paymentDate || a.paymentDate >= monthStart ? s + a.amount : s), 0);
  return Math.max(0, inv.paidAmount - sinceMonth);
}

export function buildWeekPlan(weeks: WeekBucket[], invoices: InvoiceForPlan[], asOf: Date = new Date()): WeekPlanResult[] {
  const out: WeekPlanResult[] = weeks.map((w) => ({
    weekIndex: w.weekIndex,
    lines: [],
    planned: 0,
    plannedOriginal: 0,
    earlyDeducted: 0,
    carried: 0,
    collected: 0,
    early: 0,
    outsidePlan: 0,
  }));
  const first = weeks[0]?.start;
  const last = weeks[weeks.length - 1]?.end;
  if (!first || !last) return out;
  const idxOf = (d: Date) => weeks.findIndex((w) => d >= w.start && d <= w.end);

  for (const inv of invoices) {
    const paid = inv.allocations
      .map((a) => ({ amount: a.amount, pay: a.paymentDate ? idxOf(a.paymentDate) : -1 }))
      .filter((a) => a.pay >= 0);
    const exp = inv.expectedPaymentDate ? new Date(inv.expectedPaymentDate) : null;
    let planIdx = exp ? idxOf(exp) : -1;

    // Hẹn tháng trước, NVKD chưa kịp chỉnh: vào kế hoạch tuần 1 (chưa thu thì chỉ kéo từ tháng liền trước).
    if (exp && exp < first && first >= AUTO_SLIP_FROM && first <= asOf) {
      const prevMonth = new Date(first.getFullYear(), first.getMonth() - 1, 1);
      if (paid.length > 0 || exp >= prevMonth) planIdx = 0;
    }

    if (planIdx < 0 && paid.length > 0) {
      // Chưa hẹn trong tháng nhưng đã thu trong tháng.
      const eff = exp ?? (inv.dueDate ? new Date(inv.dueDate) : null);
      if (eff && eff < first) {
        planIdx = Math.min(...paid.map((a) => a.pay)); // trượt từ tháng trước: coi như thu đúng tuần tiền về
      } else if (eff && !exp && eff <= last) {
        planIdx = idxOf(eff);
      }
    }

    if (planIdx < 0) {
      for (const a of paid) out[a.pay].outsidePlan += a.amount;
      continue;
    }

    const paidThrough = (w: number) => paid.reduce((s, a) => (a.pay <= w ? s + a.amount : s), 0);
    // Chỉ tính giá trị CÒN LẠI chưa thu tại đầu tháng (anh Quân chốt 14/11/2026): hoá đơn đã thu 1 phần từ tháng trước thì kế hoạch chỉ là phần còn lại.
    const amount = Math.max(0, inv.originalAmount - paidBeforeMonth(inv, first));
    if (amount <= 0) {
      for (const a of paid) out[a.pay].outsidePlan += a.amount; // đã thu đủ từ trước tháng: tiền về thêm không thuộc kế hoạch
      continue;
    }

    // Tuần hẹn: kế hoạch gốc trừ phần đã về sớm.
    const earlyBefore = Math.min(amount, paidThrough(planIdx - 1));
    out[planIdx].plannedOriginal += amount;
    out[planIdx].earlyDeducted += earlyBefore;
    out[planIdx].planned += amount - earlyBefore;
    out[planIdx].lines.push({ id: inv.id, kind: "planned", fromWeek: weeks[planIdx].weekIndex, amount: amount - earlyBefore, earlyDeducted: earlyBefore });

    // Các tuần sau (đã bắt đầu): khoản còn thiếu sau tuần trước được đẩy sang.
    for (let n = planIdx + 1; n < weeks.length; n++) {
      if (weeks[n].start > asOf) break; // tuần chưa tới: chưa biết có trượt hay không
      const outstanding = Math.max(0, amount - paidThrough(n - 1));
      out[n].carried += outstanding;
      out[n].planned += outstanding;
      if (outstanding > 0) out[n].lines.push({ id: inv.id, kind: "carried", fromWeek: weeks[planIdx].weekIndex, amount: outstanding, earlyDeducted: 0 });
    }

    for (const a of paid) {
      if (a.pay >= planIdx) out[a.pay].collected += a.amount;
      else out[a.pay].early += a.amount;
    }
  }
  return out;
}
