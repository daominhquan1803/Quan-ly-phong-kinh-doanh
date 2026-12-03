CREATE TABLE "purchase_lines" (
    "id" TEXT NOT NULL,
    "amisOrderId" INTEGER NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "orderNo" TEXT NOT NULL,
    "accountCode" TEXT,
    "accountName" TEXT NOT NULL,
    "orderDate" TIMESTAMP(3) NOT NULL,
    "itemCode" TEXT,
    "itemName" TEXT NOT NULL,
    "unit" TEXT,
    "quantity" DECIMAL(18,3) NOT NULL,
    "value" DECIMAL(18,2) NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "purchase_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "purchase_lines_amisOrderId_lineNo_key" ON "purchase_lines"("amisOrderId", "lineNo");
CREATE INDEX "purchase_lines_accountCode_orderDate_idx" ON "purchase_lines"("accountCode", "orderDate");
CREATE INDEX "purchase_lines_accountName_orderDate_idx" ON "purchase_lines"("accountName", "orderDate");
