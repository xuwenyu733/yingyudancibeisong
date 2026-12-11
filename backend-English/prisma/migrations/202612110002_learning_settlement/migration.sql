-- Preserve historical answers and accept valid, previously issued practice packets after synchronization conflicts.
ALTER TABLE "StudyAttempt" ADD COLUMN "diagnosticOnly" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "StudyAttempt_childId_wordId_diagnosticOnly_createdAt_idx" ON "StudyAttempt"("childId", "wordId", "diagnosticOnly", "createdAt");
ALTER TABLE "RoomContextEvidence" ADD COLUMN "evidenceHash" TEXT;
