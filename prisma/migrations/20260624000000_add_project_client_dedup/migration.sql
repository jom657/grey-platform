-- AlterTable: client tag (non-unique) + compound dedup key (unique).
-- clientEmail is a denormalized "who's the client" tag; clientDedupKey
-- (<normEmail>::<normName>) is what enforces one-project-per-(client,business)
-- so a client can own multiple projects as long as the business names differ.
ALTER TABLE "Project" ADD COLUMN     "clientEmail" TEXT;
ALTER TABLE "Project" ADD COLUMN     "clientDedupKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Project_clientDedupKey_key" ON "Project"("clientDedupKey");
