-- A7: retention (src/lib/retention) and table storage settings.
SET lock_timeout = '5s';

-- The nightly retention job deletes oldest-first by each rule's time column. These
-- columns had no index of their own (the others were indexed in A1).
CREATE INDEX "PasswordResetToken_expiresAt_idx" ON "PasswordResetToken"("expiresAt");
CREATE INDEX "ActivityLog_createdAt_idx" ON "ActivityLog"("createdAt");
CREATE INDEX "AgentConversation_updatedAt_idx" ON "AgentConversation"("updatedAt");
CREATE INDEX "SkillRun_queuedAt_idx" ON "SkillRun"("queuedAt");
CREATE INDEX "BlogContentRun_startedAt_idx" ON "BlogContentRun"("startedAt");
CREATE INDEX "MapGridRun_ranAt_idx" ON "MapGridRun"("ranAt");
CREATE INDEX "EmailQueue_createdAt_idx" ON "EmailQueue"("createdAt");

-- Task and Notification are updated in place all day (completion, read flags):
-- leave 10% free space in each page so those updates stay HOT (no index writes).
ALTER TABLE "Task" SET (fillfactor = 90);
ALTER TABLE "Notification" SET (fillfactor = 90);

-- Delete-heavy tables: vacuum after 2% dead rows instead of the default 20%, so
-- the nightly deletes are reclaimed promptly and statistics stay fresh.
ALTER TABLE "Notification" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE "ActivityLog" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE "WhatsappMessage" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE "EmailQueue" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE "GhlWebhookEvent" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE "MuseAuditLog" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE "VaultAudit" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE "SkillRun" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE "AgentMessage" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
ALTER TABLE "EmailVerificationCode" SET (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
ALTER TABLE "PasswordResetToken" SET (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);
