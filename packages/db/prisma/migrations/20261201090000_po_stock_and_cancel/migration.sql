ALTER TABLE "po_tracking_lines"
  ADD COLUMN "isStock" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "stockByName" TEXT,
  ADD COLUMN "stockAt" TIMESTAMP(3),
  ADD COLUMN "stockNote" TEXT,
  ADD COLUMN "stockNextDate" TIMESTAMP(3),
  ADD COLUMN "stockNextQty" DECIMAL(14,2),
  ADD COLUMN "stockNextBaseQty" DECIMAL(14,2),
  ADD COLUMN "cancelledQty" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "cancelledValue" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "cancelledForLate" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "po_line_cancellations" (
  "id" TEXT NOT NULL,
  "lineId" TEXT NOT NULL,
  "qty" DECIMAL(14,2) NOT NULL,
  "value" DECIMAL(18,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "note" TEXT,
  "stockStatus" TEXT,
  "createdById" TEXT NOT NULL,
  "createdByName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  "revokedByName" TEXT,
  CONSTRAINT "po_line_cancellations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "po_line_cancellations_lineId_idx" ON "po_line_cancellations"("lineId");

ALTER TABLE "po_line_cancellations"
  ADD CONSTRAINT "po_line_cancellations_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "po_tracking_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;
