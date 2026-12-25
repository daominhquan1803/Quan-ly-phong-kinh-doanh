-- Theo dõi tiếp cận khách tiềm năng trên app (anh Quân 25/12/2026). Chỉ thêm cột/bảng, không đổi dữ liệu cũ.
ALTER TABLE "lead_prospects"
  ADD COLUMN "appOwned" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "receivedAt" DATE,
  ADD COLUMN "track" TEXT NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "waitUntil" DATE,
  ADD COLUMN "m1DoneAt" DATE,
  ADD COLUMN "m2DoneAt" DATE,
  ADD COLUMN "m3DoneAt" DATE,
  ADD COLUMN "m4DoneAt" DATE,
  ADD COLUMN "extendedAt" TIMESTAMP(3),
  ADD COLUMN "extendDays" INTEGER,
  ADD COLUMN "extendReason" TEXT,
  ADD COLUMN "reclaimNote" TEXT,
  ADD COLUMN "customerId" TEXT;

CREATE INDEX "lead_prospects_track_idx" ON "lead_prospects"("track");

CREATE TABLE "lead_prospect_steps" (
  "id" TEXT NOT NULL,
  "prospectId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "stepDate" DATE NOT NULL,
  "channel" TEXT NOT NULL,
  "contactName" TEXT,
  "contactRole" TEXT,
  "contactInfo" TEXT,
  "result" TEXT NOT NULL,
  "note" TEXT,
  "nextStep" TEXT,
  "nextDate" DATE,
  "milestone" INTEGER,
  "kind" TEXT NOT NULL DEFAULT 'STEP',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "lead_prospect_steps_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "lead_prospect_steps_prospectId_stepDate_idx" ON "lead_prospect_steps"("prospectId", "stepDate");
ALTER TABLE "lead_prospect_steps" ADD CONSTRAINT "lead_prospect_steps_prospectId_fkey" FOREIGN KEY ("prospectId") REFERENCES "lead_prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
