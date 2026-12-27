-- Existing textbook IDs keep their original order. Appended entries follow.
ALTER TABLE "Word" ADD COLUMN "sortOrder" INTEGER;
ALTER TABLE "ReviewState" ADD COLUMN "exposureUnknown" BOOLEAN NOT NULL DEFAULT false;
UPDATE "ReviewState" SET "exposureUnknown" = 1 WHERE "lastStudiedAt" IS NULL;
ALTER TABLE "StudyAttempt" ADD COLUMN "lateSyncPending" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StudyAttempt" ADD COLUMN "freshContext" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "FamilyCredential" ADD COLUMN "reviewTicket" TEXT;
ALTER TABLE "FamilyCredential" ADD COLUMN "reviewOpenedAt" DATETIME;
ALTER TABLE "FamilyCredential" ADD COLUMN "reviewSeenAt" DATETIME;
