CREATE TABLE "qc_check_settings" (
    "id" TEXT NOT NULL DEFAULT 'main',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "dryRun" BOOLEAN NOT NULL DEFAULT true,
    "ownerUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "qc_check_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "draft_order_qc_checks" (
    "amisOrderId" INTEGER NOT NULL,
    "orderNo" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "employeeCode" TEXT,
    "codes" TEXT[],
    "conclusion" TEXT NOT NULL,
    "results" JSONB NOT NULL,
    "hash" TEXT NOT NULL,
    "lastSentAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "draft_order_qc_checks_pkey" PRIMARY KEY ("amisOrderId")
);
