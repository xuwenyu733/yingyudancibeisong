-- AlterTable
ALTER TABLE "FamilyCredential" ADD COLUMN "recoveryDigest" TEXT;

-- AlterTable
ALTER TABLE "ReviewState" ADD COLUMN "lastExercise" TEXT;
ALTER TABLE "ReviewState" ADD COLUMN "lastExerciseCorrect" BOOLEAN;
ALTER TABLE "ReviewState" ADD COLUMN "recallAssessedAt" DATETIME;

-- CreateTable
CREATE TABLE "RoomLearningCredit" (
    "sequence" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "childId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    CONSTRAINT "RoomLearningCredit_childId_fkey" FOREIGN KEY ("childId") REFERENCES "Child" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RoomLearningBackfill" (
    "childId" TEXT NOT NULL PRIMARY KEY,
    CONSTRAINT "RoomLearningBackfill_childId_fkey" FOREIGN KEY ("childId") REFERENCES "Child" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WordImportRevision" (
    "sequence" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "unitId" TEXT NOT NULL,
    "changes" TEXT NOT NULL,
    "publishedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revertedAt" DATETIME,
    CONSTRAINT "WordImportRevision_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Add defaults without rebuilding tables or dropping existing records.
ALTER TABLE "Parent" ADD COLUMN "authRevision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Word" ADD COLUMN "retired" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StudyAttempt" ADD COLUMN "recallAssessment" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "RoomLearningCredit_eventId_key" ON "RoomLearningCredit"("eventId");
CREATE INDEX "RoomLearningCredit_childId_sequence_idx" ON "RoomLearningCredit"("childId", "sequence");
CREATE INDEX "WordImportRevision_unitId_sequence_idx" ON "WordImportRevision"("unitId", "sequence");
