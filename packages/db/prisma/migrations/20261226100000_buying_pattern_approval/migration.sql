-- Duyệt đổi kiểu mua khách (anh Quân 26/12/2026). KHÔNG đổi nhãn khách nào.
ALTER TYPE "NotificationType" ADD VALUE 'PATTERN_REVIEW';

CREATE TYPE "BuyingPatternStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REVERTED', 'EXPIRED', 'INITIAL');

CREATE TABLE "buying_pattern_changes" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "fromPattern" "CustomerBuyingPattern" NOT NULL,
    "toPattern" "CustomerBuyingPattern" NOT NULL,
    "status" "BuyingPatternStatus" NOT NULL,
    "requestedById" TEXT,
    "decidedById" TEXT,
    "reason" TEXT NOT NULL,
    "reviewDate" TIMESTAMP(3),
    "seasonMonths" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "seasonLeadMonths" INTEGER NOT NULL DEFAULT 2,
    "requestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "buying_pattern_changes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "buying_pattern_changes_requestId_key" ON "buying_pattern_changes"("requestId");
CREATE INDEX "buying_pattern_changes_customerId_createdAt_idx" ON "buying_pattern_changes"("customerId", "createdAt");
ALTER TABLE "buying_pattern_changes" ADD CONSTRAINT "buying_pattern_changes_customerId_fkey"
    FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "buying_pattern_changes" ADD CONSTRAINT "buying_pattern_changes_requestId_fkey"
    FOREIGN KEY ("requestId") REFERENCES "buying_pattern_changes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Khách đang gắn theo vụ / dự án: tạo bản ghi khởi tạo, ADMIN xác nhận trong 30 ngày.
INSERT INTO "buying_pattern_changes" ("id", "customerId", "fromPattern", "toPattern", "status", "reason", "reviewDate", "seasonMonths", "seasonLeadMonths")
SELECT 'init_' || "id", "id", "buyingPattern", "buyingPattern", 'INITIAL', 'Người yêu cầu: không rõ (trước khi có tính năng)',
       (now() AT TIME ZONE 'UTC') + INTERVAL '30 days', "seasonMonths", "seasonLeadMonths"
FROM "customers" WHERE "buyingPattern" <> 'REGULAR';

-- Lịch sử không sửa, không xoá.
CREATE FUNCTION "buying_pattern_changes_readonly"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'buying_pattern_changes chỉ được thêm, không sửa/xoá';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "buying_pattern_changes_no_edit" BEFORE UPDATE OR DELETE ON "buying_pattern_changes"
    FOR EACH ROW EXECUTE FUNCTION "buying_pattern_changes_readonly"();
