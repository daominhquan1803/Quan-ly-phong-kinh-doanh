-- CreateTable
CREATE TABLE "new_customers" (
    "id" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "contactedAt" TIMESTAMP(3) NOT NULL,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "need" TEXT,
    "stage" TEXT NOT NULL DEFAULT 'CONTACTED',
    "nextAction" TEXT,
    "nextActionAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3) NOT NULL,
    "extendTo" TIMESTAMP(3),
    "extendReason" TEXT,
    "directive" TEXT,
    "directiveDue" TIMESTAMP(3),
    "directiveDone" TIMESTAMP(3),
    "lostReason" TEXT,
    "lostNote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "new_customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "new_customer_notes" (
    "id" TEXT NOT NULL,
    "newCustomerId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "new_customer_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "new_customers_nameKey_key" ON "new_customers"("nameKey");

-- CreateIndex
CREATE INDEX "new_customer_notes_newCustomerId_createdAt_idx" ON "new_customer_notes"("newCustomerId", "createdAt");

-- AddForeignKey
ALTER TABLE "new_customers" ADD CONSTRAINT "new_customers_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "new_customer_notes" ADD CONSTRAINT "new_customer_notes_newCustomerId_fkey" FOREIGN KEY ("newCustomerId") REFERENCES "new_customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "new_customer_notes" ADD CONSTRAINT "new_customer_notes_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

