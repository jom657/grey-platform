-- CreateTable
CREATE TABLE "ClientGoals" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "goal" TEXT,
    "strategy" TEXT,
    "roadmap90" TEXT,
    "roadmap3to6" TEXT,
    "roadmap7to9" TEXT,
    "roadmap12" TEXT,
    "startedOn" DATE,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientGoals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClientGoals_clientAccountId_key" ON "ClientGoals"("clientAccountId");

-- AddForeignKey
ALTER TABLE "ClientGoals" ADD CONSTRAINT "ClientGoals_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
