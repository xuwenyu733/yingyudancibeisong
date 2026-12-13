-- Existing attempts cannot distinguish a guided choice from an explicit
-- hint. Leave these records unknown rather than inventing a history.
ALTER TABLE "StudyAttempt" ADD COLUMN "answerSupport" TEXT;
