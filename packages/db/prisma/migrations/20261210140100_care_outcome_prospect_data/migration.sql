-- Lần ghi nhập từ Google Sheet của khách tiềm năng (mã KHM-) trước đây bị gán "Vẫn mua bình thường".
-- Tách khỏi migration thêm giá trị enum: Postgres không cho dùng giá trị mới trong cùng giao dịch.
UPDATE "customer_care_logs" l SET "outcome" = 'PROSPECT'
FROM "customers" c
WHERE c."id" = l."customerId" AND l."outcome" = 'NORMAL' AND l."sheetKey" IS NOT NULL AND c."customerCode" LIKE 'KHM-%';
