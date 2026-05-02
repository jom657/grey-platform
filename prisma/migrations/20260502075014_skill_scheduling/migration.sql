-- CreateTable
CREATE TABLE "ScheduledSkill" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "skillId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "cronExpr" TEXT NOT NULL,
    "input" JSONB,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "lastRunOk" BOOLEAN,
    "lastRunError" TEXT,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScheduledSkill_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ScheduledSkill_enabled_nextRunAt_idx" ON "ScheduledSkill"("enabled", "nextRunAt");

-- CreateIndex
CREATE INDEX "ScheduledSkill_clientId_idx" ON "ScheduledSkill"("clientId");

-- CreateIndex
CREATE INDEX "ScheduledSkill_skillId_idx" ON "ScheduledSkill"("skillId");

-- AddForeignKey
ALTER TABLE "ScheduledSkill" ADD CONSTRAINT "ScheduledSkill_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "Skill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledSkill" ADD CONSTRAINT "ScheduledSkill_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledSkill" ADD CONSTRAINT "ScheduledSkill_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
