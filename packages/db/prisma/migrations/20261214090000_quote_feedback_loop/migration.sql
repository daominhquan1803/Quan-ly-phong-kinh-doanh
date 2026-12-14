-- AlterTable
ALTER TABLE "quote_requests" ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "followUpAt" TIMESTAMP(3),
ADD COLUMN     "lostNote" TEXT,
ADD COLUMN     "lostNoteApp" TEXT,
ADD COLUMN     "lostReason" TEXT,
ADD COLUMN     "lostReasonApp" TEXT,
ADD COLUMN     "nextAction" TEXT,
ADD COLUMN     "nextActionAt" TIMESTAMP(3),
ADD COLUMN     "nextOwnerId" TEXT,
ADD COLUMN     "quotedL1At" TIMESTAMP(3),
ADD COLUMN     "quotedL2At" TIMESTAMP(3),
ADD COLUMN     "quotedL3At" TIMESTAMP(3),
ADD COLUMN     "stageSince" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "quote_stage_events" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sourceCode" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quote_stage_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "quote_stage_events_sourceId_key" ON "quote_stage_events"("sourceId");

-- CreateIndex
CREATE INDEX "quote_stage_events_sourceCode_at_idx" ON "quote_stage_events"("sourceCode", "at");

-- AddForeignKey
ALTER TABLE "quote_requests" ADD CONSTRAINT "quote_requests_nextOwnerId_fkey" FOREIGN KEY ("nextOwnerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

