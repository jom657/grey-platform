-- CreateTable
CREATE TABLE "GlobalAgentProject" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GlobalAgentProject_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GlobalAgentProject_agentId_idx" ON "GlobalAgentProject"("agentId");

-- CreateIndex
CREATE INDEX "GlobalAgentProject_projectId_idx" ON "GlobalAgentProject"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "GlobalAgentProject_agentId_projectId_key" ON "GlobalAgentProject"("agentId", "projectId");

-- AddForeignKey
ALTER TABLE "GlobalAgentProject" ADD CONSTRAINT "GlobalAgentProject_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GlobalAgentProject" ADD CONSTRAINT "GlobalAgentProject_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
