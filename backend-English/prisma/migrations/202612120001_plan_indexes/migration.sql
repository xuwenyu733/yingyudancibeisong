CREATE INDEX "Word_unitId_retired_id_idx" ON "Word" ("unitId", "retired", "id");
CREATE INDEX "Unit_textbookId_order_id_idx" ON "Unit" ("textbookId", "order", "id");
CREATE INDEX "RoomContextEvidence_childId_completedAt_idx" ON "RoomContextEvidence" ("childId", "completedAt");
CREATE INDEX "ReviewState_childId_box_nextReviewAt_wordId_idx" ON "ReviewState" ("childId", "box", "nextReviewAt", "wordId");
