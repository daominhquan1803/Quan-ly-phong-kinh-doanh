CREATE TABLE "kpi_month_snapshots" (
  "id" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "version" INTEGER NOT NULL,
  "data" JSONB NOT NULL,
  "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedById" TEXT NOT NULL,
  "reopenedAt" TIMESTAMP(3),
  "reopenedById" TEXT,
  "reopenReason" TEXT,
  CONSTRAINT "kpi_month_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "kpi_month_snapshots_year_month_version_key" ON "kpi_month_snapshots"("year", "month", "version");
CREATE UNIQUE INDEX "kpi_month_snapshots_active_key" ON "kpi_month_snapshots"("year", "month") WHERE "reopenedAt" IS NULL;

CREATE TABLE "kpi_review_notes" (
  "id" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "userId" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "updatedById" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "kpi_review_notes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "kpi_review_notes_year_month_userId_key" ON "kpi_review_notes"("year", "month", "userId");
