-- Retention (src/lib/retention/rules.ts) picks old rows by createdAt in batches.
-- CreateIndex
CREATE INDEX "AgencyPreviewAudit_createdAt_idx" ON "AgencyPreviewAudit"("createdAt");
