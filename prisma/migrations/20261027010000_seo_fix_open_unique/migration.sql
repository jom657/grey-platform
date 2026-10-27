-- One OPEN fix per (client, page, type). Prisma can't model a partial index, so
-- it lives only here; inserts use skipDuplicates (ON CONFLICT DO NOTHING).
CREATE UNIQUE INDEX "SeoFix_open_page_type_key" ON "SeoFix"("clientAccountId", "pageUrl", "type") WHERE "status" = 'OPEN';
