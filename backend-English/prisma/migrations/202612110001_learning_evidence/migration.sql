-- Add learning evidence without rewriting the existing review or attempt tables.
ALTER TABLE "ReviewState" ADD COLUMN "recall30AssessedAt" DATETIME;
CREATE INDEX "ReviewState_childId_createdAt_idx" ON "ReviewState"("childId", "createdAt");

ALTER TABLE "StudyAttempt" ADD COLUMN "assessmentDays" INTEGER;
ALTER TABLE "StudyAttempt" ADD COLUMN "assessmentCohortDay" TEXT;
ALTER TABLE "StudyAttempt" ADD COLUMN "outsideWindow" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StudyAttempt" ADD COLUMN "recentExposure" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StudyAttempt" ADD COLUMN "exposureGapSeconds" INTEGER;
ALTER TABLE "StudyAttempt" ADD COLUMN "exercise" TEXT;
ALTER TABLE "StudyAttempt" ADD COLUMN "skill" TEXT;
ALTER TABLE "StudyAttempt" ADD COLUMN "assisted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StudyAttempt" ADD COLUMN "readingFallback" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StudyAttempt" ADD COLUMN "errorKind" TEXT;
CREATE INDEX "StudyAttempt_childId_assessmentCohortDay_idx" ON "StudyAttempt"("childId", "assessmentCohortDay");

CREATE TABLE "WordSkillState" (
    "childId" TEXT NOT NULL,
    "wordId" TEXT NOT NULL,
    "skill" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "independentStreak" INTEGER NOT NULL DEFAULT 0,
    "lastIndependentAt" DATETIME,
    "lastAt" DATETIME NOT NULL,
    "dueAt" DATETIME NOT NULL,
    "lastError" TEXT,
    PRIMARY KEY ("childId", "wordId", "skill"),
    CONSTRAINT "WordSkillState_childId_fkey" FOREIGN KEY ("childId") REFERENCES "Child" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WordSkillState_wordId_fkey" FOREIGN KEY ("wordId") REFERENCES "Word" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "WordSkillState_childId_dueAt_idx" ON "WordSkillState"("childId", "dueAt");

CREATE TABLE "RoomContextEvidence" (
    "childId" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "activity" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "stepCount" INTEGER NOT NULL,
    "independentCorrect" INTEGER NOT NULL,
    "assisted" INTEGER NOT NULL,
    "firstErrorSteps" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL,
    "completedAt" DATETIME NOT NULL,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("childId", "attemptId"),
    CONSTRAINT "RoomContextEvidence_childId_fkey" FOREIGN KEY ("childId") REFERENCES "Child" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "RoomContextEvidence_childId_receivedAt_idx" ON "RoomContextEvidence"("childId", "receivedAt");
