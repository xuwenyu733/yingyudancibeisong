ALTER TABLE "FamilyCredential" ADD COLUMN "reviewOwner" TEXT;
ALTER TABLE "FamilyCredential" ADD COLUMN "reviewOutcome" TEXT;
ALTER TABLE "FamilyCredential" ADD COLUMN "reviewClosedAt" DATETIME;
ALTER TABLE "FamilyCredential" ADD COLUMN "erasureSubjects" TEXT;
ALTER TABLE "Child" ADD COLUMN "archiveSource" TEXT;
ALTER TABLE "Child" ADD COLUMN "previousGrade" INTEGER;
ALTER TABLE "Child" ADD COLUMN "previousBook" TEXT;
ALTER TABLE "Child" ADD COLUMN "promotedAt" DATETIME;
ALTER TABLE "DailyTaskClaim" ADD COLUMN "snapshot" TEXT;
ALTER TABLE "StudyAttempt" ADD COLUMN "spellingSnapshot" TEXT;
ALTER TABLE "StudyAttempt" ADD COLUMN "meaningSnapshot" TEXT;
ALTER TABLE "StudyAttempt" ADD COLUMN "deferredDay" TEXT;
ALTER TABLE "ReviewState" ADD COLUMN "fromArchive" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PracticeSession" ADD COLUMN "recallKey" TEXT;
ALTER TABLE "FamilyDevice" ADD COLUMN "alias" TEXT;
ALTER TABLE "AdminUser" ADD COLUMN "sessionRevision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ReminderSetting" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX "PracticeSession_recallKey_key" ON "PracticeSession"("recallKey");

CREATE TABLE "AdminAuditQueue" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "data" TEXT NOT NULL,
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "ChildRemoval" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "parentId" TEXT NOT NULL,
 "removedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ChildRemoval_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Parent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ChildRemoval_parentId_removedAt_idx" ON "ChildRemoval"("parentId","removedAt");

CREATE TABLE "WordExposure" (
 "childId" TEXT NOT NULL,
 "cue" TEXT NOT NULL,
 "sessionId" TEXT NOT NULL,
 "issuedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("childId","cue"),
 CONSTRAINT "WordExposure_childId_fkey" FOREIGN KEY ("childId") REFERENCES "Child" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
UPDATE "ReviewState" SET "fromArchive"=true WHERE "exposureUnknown"=true AND "lastStudiedAt" IS NULL;
