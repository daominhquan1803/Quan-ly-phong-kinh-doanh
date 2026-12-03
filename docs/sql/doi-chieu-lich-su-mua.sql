-- Chỉ đọc. Đối chiếu lịch sử mua nạp từ AMIS.
-- 1. Lần nạp gần nhất
SELECT "status", "startedAt", "finishedAt", "message" FROM "sync_logs" WHERE "jobType" = 'AMIS_PURCHASE_LINES' ORDER BY "startedAt" DESC LIMIT 3;

-- 2. AMIS có đơn từ năm nào (giờ Việt Nam)
SELECT EXTRACT(YEAR FROM "orderDate" + interval '7 hours') AS nam, COUNT(DISTINCT "amisOrderId") AS so_don, COUNT(*) AS so_dong, SUM("value") AS gia_tri
FROM "purchase_lines" GROUP BY 1 ORDER BY 1;

-- 3. 20 khách lớn nhất năm 2026, để anh chọn 2-3 khách đối chiếu sổ kế toán
SELECT "accountCode", "accountName",
       SUM("value") FILTER (WHERE EXTRACT(YEAR FROM "orderDate" + interval '7 hours') = 2025) AS nam_2025,
       SUM("value") FILTER (WHERE EXTRACT(YEAR FROM "orderDate" + interval '7 hours') = 2026) AS nam_2026
FROM "purchase_lines" GROUP BY 1, 2 ORDER BY nam_2026 DESC NULLS LAST LIMIT 20;

-- 4. Một tên khách nhiều mã, hoặc một mã nhiều tên
SELECT "accountName", array_agg(DISTINCT "accountCode") AS cac_ma FROM "purchase_lines" GROUP BY 1 HAVING COUNT(DISTINCT "accountCode") > 1;
SELECT "accountCode", array_agg(DISTINCT "accountName") AS cac_ten FROM "purchase_lines" WHERE "accountCode" IS NOT NULL GROUP BY 1 HAVING COUNT(DISTINCT "accountName") > 1;

-- 5. Mã hàng có thể bị đổi: cùng khách, cùng tên hàng, nhiều mã
SELECT "accountName", "itemName", array_agg(DISTINCT "itemCode") AS cac_ma FROM "purchase_lines" GROUP BY 1, 2 HAVING COUNT(DISTINCT "itemCode") > 1 ORDER BY 1 LIMIT 100;

-- 6. Dòng thiếu mã hàng
SELECT COUNT(*) FILTER (WHERE "itemCode" IS NULL) AS thieu_ma, COUNT(*) AS tong FROM "purchase_lines";
