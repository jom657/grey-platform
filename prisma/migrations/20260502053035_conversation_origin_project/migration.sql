-- AlterTable
ALTER TABLE "AgentConversation" ADD COLUMN     "origin" "UsageOrigin" NOT NULL DEFAULT 'AGENTS_TAB',
ADD COLUMN     "projectId" TEXT;

-- AddForeignKey
ALTER TABLE "AgentConversation" ADD CONSTRAINT "AgentConversation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
