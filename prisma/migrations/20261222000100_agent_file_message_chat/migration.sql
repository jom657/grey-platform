-- A chat file's message must be in the file's chat (so in the same agency).

-- CreateIndex
CREATE UNIQUE INDEX "AgentChatMessage_id_chatId_key" ON "AgentChatMessage"("id", "chatId");

-- DropForeignKey
ALTER TABLE "AgentFile" DROP CONSTRAINT "AgentFile_messageId_fkey";

-- DropIndex
DROP INDEX "AgentFile_messageId_idx";

-- CreateIndex
CREATE INDEX "AgentFile_messageId_chatId_idx" ON "AgentFile"("messageId", "chatId");

-- AddForeignKey
ALTER TABLE "AgentFile" ADD CONSTRAINT "AgentFile_messageId_chatId_fkey" FOREIGN KEY ("messageId", "chatId") REFERENCES "AgentChatMessage"("id", "chatId") ON DELETE CASCADE ON UPDATE CASCADE;
