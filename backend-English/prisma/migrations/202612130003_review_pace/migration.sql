-- Preserve the fixed goal for existing families. Pacing is an explicit per-child choice.
ALTER TABLE "Child" ADD COLUMN "paceWithReviews" BOOLEAN NOT NULL DEFAULT false;
