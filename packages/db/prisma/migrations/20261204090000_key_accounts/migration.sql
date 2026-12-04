-- AlterTable
ALTER TABLE "customer_care_logs" ADD COLUMN     "contactId" TEXT;

-- CreateTable
CREATE TABLE "key_accounts" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "contactCycleDays" INTEGER,
    "meetCycleDays" INTEGER NOT NULL DEFAULT 30,

    CONSTRAINT "key_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_contacts" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "roles" TEXT[],
    "phone" TEXT,
    "email" TEXT,
    "relationNote" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_goals" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "quarter" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "target" DECIMAL(18,2) NOT NULL,
    "deadline" TIMESTAMP(3) NOT NULL,
    "basis" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "result" TEXT,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "key_goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_actions" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "goalId" TEXT,
    "content" TEXT NOT NULL,
    "assigneeId" TEXT NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "dueHistory" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "result" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "key_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_issues" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "resolution" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "key_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_issue_updates" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "key_issue_updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_notes" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "key_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_purchase_aliases" (
    "accountKey" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "accountCode" TEXT,
    "customerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "key_purchase_aliases_pkey" PRIMARY KEY ("accountKey")
);

-- CreateIndex
CREATE INDEX "key_accounts_customerId_idx" ON "key_accounts"("customerId");

-- CreateIndex
CREATE INDEX "customer_contacts_customerId_idx" ON "customer_contacts"("customerId");

-- CreateIndex
CREATE INDEX "key_goals_customerId_year_quarter_idx" ON "key_goals"("customerId", "year", "quarter");

-- CreateIndex
CREATE INDEX "key_actions_customerId_status_idx" ON "key_actions"("customerId", "status");

-- CreateIndex
CREATE INDEX "key_actions_assigneeId_status_idx" ON "key_actions"("assigneeId", "status");

-- CreateIndex
CREATE INDEX "key_issues_customerId_closedAt_idx" ON "key_issues"("customerId", "closedAt");

-- CreateIndex
CREATE INDEX "key_notes_customerId_createdAt_idx" ON "key_notes"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "key_purchase_aliases_customerId_idx" ON "key_purchase_aliases"("customerId");

-- AddForeignKey
ALTER TABLE "customer_care_logs" ADD CONSTRAINT "customer_care_logs_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "customer_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_accounts" ADD CONSTRAINT "key_accounts_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_contacts" ADD CONSTRAINT "customer_contacts_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_goals" ADD CONSTRAINT "key_goals_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_actions" ADD CONSTRAINT "key_actions_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_actions" ADD CONSTRAINT "key_actions_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "key_goals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_actions" ADD CONSTRAINT "key_actions_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_issues" ADD CONSTRAINT "key_issues_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_issues" ADD CONSTRAINT "key_issues_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_issue_updates" ADD CONSTRAINT "key_issue_updates_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "key_issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_issue_updates" ADD CONSTRAINT "key_issue_updates_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_notes" ADD CONSTRAINT "key_notes_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_notes" ADD CONSTRAINT "key_notes_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_purchase_aliases" ADD CONSTRAINT "key_purchase_aliases_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Mỗi khách chỉ 1 lượt đang ở trong nhóm.
CREATE UNIQUE INDEX "key_accounts_active_customer_key" ON "key_accounts"("customerId") WHERE "removedAt" IS NULL;
