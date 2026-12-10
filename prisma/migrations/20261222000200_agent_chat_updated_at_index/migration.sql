-- The retention rule AgentChat.idle picks idle chats in batches ordered by "updatedAt".

-- CreateIndex
CREATE INDEX "AgentChat_updatedAt_idx" ON "AgentChat"("updatedAt");
