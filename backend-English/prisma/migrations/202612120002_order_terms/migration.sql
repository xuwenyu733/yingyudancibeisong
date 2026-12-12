-- New orders keep the displayed terms. Old orders retain the original plan defaults.
ALTER TABLE "Order" ADD COLUMN "planName" TEXT;
ALTER TABLE "Order" ADD COLUMN "planDays" INTEGER;
ALTER TABLE "Membership" ADD COLUMN "planName" TEXT;
