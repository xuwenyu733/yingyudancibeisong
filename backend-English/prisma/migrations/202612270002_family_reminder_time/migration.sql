-- A NULL time preserves the original server check schedule.
ALTER TABLE "ReminderSetting" ADD COLUMN "reminderTime" TEXT;
