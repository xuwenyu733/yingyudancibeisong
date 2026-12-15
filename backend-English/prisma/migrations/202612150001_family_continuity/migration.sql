-- Additive migration. Existing family accounts, tests, room credits and progress are unchanged.
CREATE TABLE "FamilyDevice" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "parentId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" DATETIME NOT NULL,
  "revokedAt" DATETIME,
  CONSTRAINT "FamilyDevice_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Parent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "FamilyDevice_parentId_revision_expiresAt_idx" ON "FamilyDevice"("parentId", "revision", "expiresAt");

CREATE TABLE "StudyCheckpoint" (
  "sessionId" TEXT NOT NULL PRIMARY KEY,
  "version" INTEGER NOT NULL,
  "editId" TEXT NOT NULL,
  "route" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" DATETIME,
  CONSTRAINT "StudyCheckpoint_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PracticeSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "StudyCheckpoint_finishedAt_updatedAt_idx" ON "StudyCheckpoint"("finishedAt", "updatedAt");
