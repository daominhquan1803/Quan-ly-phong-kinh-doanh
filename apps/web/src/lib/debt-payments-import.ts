// Ghi các dòng "Tiền về" đã đọc được vào công nợ (khớp hoá đơn + chặn trùng). Dùng chung cho nhập file và đọc Google Sheet.
import { prisma } from "@hoanggia/db";
import type { ParsedPaymentRow } from "@/lib/debt-payments-parser";
import { remainingAmount } from "@/lib/debt-status";
import { planPaymentAllocation } from "@/lib/debt-payment-allocation";
import { findFuzzyDuplicates } from "@/lib/debt-reconcile";

export async function importPayments({
  rows,
  errors,
  fileName,
  userId,
  dryRun = false,
  skipEmptyBatch = false,
}: {
  rows: ParsedPaymentRow[];
  errors: { rowNumber: number; message: string }[];
  fileName: string;
  userId: string;
  dryRun?: boolean;
  skipEmptyBatch?: boolean;
}) {
  const codes = Array.from(new Set(rows.map((r) => r.customerCode).filter((c): c is string => !!c)));
  // remaining giữ TRONG BỘ NHỚ, cập nhật dần khi xử lý từng dòng trong CÙNG file — để 2 giao
  // dịch "Tiền về" của cùng 1 khách trong cùng file không vô tình cùng trừ vào đúng 1 hoá đơn.
  const invoicesByCode = new Map<
    string,
    { id: string; invoiceNumber: string | null; invoiceDate: Date | null; remaining: number; supersedes: string[] }[]
  >();
  if (codes.length > 0) {
    const invoices = await prisma.debtInvoice.findMany({
      where: { customerCode: { in: codes } },
      select: { id: true, customerCode: true, invoiceNumber: true, invoiceDate: true, originalAmount: true, paidAmount: true, supersedes: true },
    });
    for (const inv of invoices) {
      const list = invoicesByCode.get(inv.customerCode) ?? [];
      list.push({
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.invoiceDate,
        remaining: remainingAmount(Number(inv.originalAmount), Number(inv.paidAmount)),
        supersedes: inv.supersedes ?? [],
      });
      invoicesByCode.set(inv.customerCode, list);
    }
  }

  // Chặn ghi trùng khi up lại đúng file (hoặc file có dòng lặp) — so theo sourceHash (nội dung
  // dòng: ngày + mã KH + số tiền + mô tả), xem debt-payments-parser.ts và DebtPayment.sourceHash.
  const existingHashes = new Set(
    (
      await prisma.debtPayment.findMany({
        where: { sourceHash: { in: rows.map((r) => r.sourceHash) } },
        select: { sourceHash: true },
      })
    ).map((p) => p.sourceHash)
  );

  // Trùng "mềm": cùng giao dịch nằm trong file khác (số tiền + nội dung giống hệt, mã khách/ngày có thể khác) — xem
  // lib/debt-payment-dedupe.ts. Bỏ qua và liệt kê để admin kiểm tra.
  const fuzzy = await findFuzzyDuplicates(prisma, rows);

  // Lọc trùng trước, rồi mới tạo lô: tự đọc sheet mỗi giờ không được đẻ lô rỗng, chạy thử thì không ghi gì.
  const fresh: ParsedPaymentRow[] = [];
  const fuzzyDuplicates: { rowNumber: number; amount: number; customerCode: string | null }[] = [];
  let duplicateSkippedCount = 0;
  for (const [rowIdx, row] of rows.entries()) {
    if (existingHashes.has(row.sourceHash)) {
      duplicateSkippedCount++;
      continue;
    }
    if (fuzzy.has(rowIdx)) {
      duplicateSkippedCount++;
      fuzzyDuplicates.push({ rowNumber: row.rowNumber, amount: row.amount, customerCode: row.customerCode });
      continue;
    }
    existingHashes.add(row.sourceHash); // phòng file có dòng lặp y hệt ngay trong chính nó
    fresh.push(row);
  }

  let matchedCount = 0;
  let partialCount = 0;
  let unmatchedCount = 0;
  const batch =
    dryRun || (skipEmptyBatch && fresh.length === 0)
      ? null
      : await prisma.debtImportBatch.create({
          data: {
            type: "PAYMENTS",
            fileName,
            totalRows: rows.length,
            createdCount: 0,
            updatedCount: 0,
            errorCount: errors.length,
            errorReport: errors.length ? errors : undefined,
            createdById: userId,
          },
        });

  for (const row of batch ? fresh : []) {
    const candidateInvoices = row.customerCode ? invoicesByCode.get(row.customerCode) ?? [] : [];
    const plan = planPaymentAllocation(
      { amount: row.amount, candidateInvoiceNumbers: row.candidateInvoiceNumbers },
      candidateInvoices
    );

    await prisma.$transaction(async (tx) => {
      const payment = await tx.debtPayment.create({
        data: {
          paymentDate: row.paymentDate,
          customerCode: row.customerCode,
          customerName: row.customerName,
          rawDescription: row.rawDescription,
          amount: row.amount,
          note: row.note,
          matchStatus: plan.matchStatus,
          importBatchId: batch!.id,
          sourceHash: row.sourceHash,
        },
      });
      for (const alloc of plan.allocations) {
        await tx.debtPaymentAllocation.create({
          data: { paymentId: payment.id, invoiceId: alloc.invoiceId, amount: alloc.amount, matchMethod: alloc.matchMethod },
        });
        await tx.debtInvoice.update({
          where: { id: alloc.invoiceId },
          data: { paidAmount: { increment: alloc.amount } },
        });
      }
    });

    // Cập nhật remaining trong bộ nhớ cho các dòng tiếp theo của cùng khách trong file này.
    for (const alloc of plan.allocations) {
      const inv = candidateInvoices.find((i) => i.id === alloc.invoiceId);
      if (inv) inv.remaining -= alloc.amount;
    }

    if (plan.matchStatus === "MATCHED") matchedCount++;
    else if (plan.matchStatus === "PARTIAL") partialCount++;
    else unmatchedCount++;
  }

  if (batch) {
    await prisma.debtImportBatch.update({
      where: { id: batch.id },
      data: { createdCount: fresh.length, updatedCount: matchedCount + partialCount },
    });
  }

  return {
    batchId: batch?.id ?? null,
    totalRows: rows.length,
    errorCount: errors.length,
    errors,
    matchedCount,
    partialCount,
    unmatchedCount,
    duplicateSkippedCount,
    fuzzyDuplicates,
    newRows: fresh.map((r) => ({
      rowNumber: r.rowNumber,
      paymentDate: r.paymentDate,
      customerCode: r.customerCode,
      customerName: r.customerName,
      amount: r.amount,
    })),
  };
}
