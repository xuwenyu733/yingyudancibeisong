-- Keep purchase times and wallet entries unchanged. Older equipped items
-- receive their first revision and are reconciled once in the active room.
ALTER TABLE "InventoryItem" ADD COLUMN "presetVersion" INTEGER NOT NULL DEFAULT 0;
UPDATE "InventoryItem" SET "presetVersion" = 1 WHERE "equipped" = 1;
