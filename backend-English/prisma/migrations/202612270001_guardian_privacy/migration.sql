-- Old families must explicitly confirm the current notice. Never infer consent.
ALTER TABLE "FamilyCredential" ADD COLUMN "consentVersion" TEXT;
ALTER TABLE "FamilyCredential" ADD COLUMN "consentedAt" DATETIME;
ALTER TABLE "FamilyCredential" ADD COLUMN "erasureScope" TEXT;
ALTER TABLE "FamilyCredential" ADD COLUMN "roomClearedIds" TEXT;
CREATE TABLE "WechatConsent" (
  "parentId" TEXT NOT NULL PRIMARY KEY,
  "version" TEXT NOT NULL,
  "acceptedAt" DATETIME NOT NULL,
  CONSTRAINT "WechatConsent_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Parent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
