-- CreateEnum
CREATE TYPE "ServiceCode" AS ENUM ('SEO', 'LOCAL_SEO', 'GBP', 'PPC_GOOGLE', 'LSA', 'META_ADS', 'WEB_DESIGN', 'BRAND_LOGO');

-- CreateEnum
CREATE TYPE "OnboardingStepStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'SKIPPED', 'COMPLETED');

-- CreateTable
CREATE TABLE "ProjectService" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "code" "ServiceCode" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectService_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectOnboarding" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "progressPct" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectOnboarding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnboardingStepState" (
    "id" TEXT NOT NULL,
    "onboardingId" TEXT NOT NULL,
    "stepKey" TEXT NOT NULL,
    "status" "OnboardingStepStatus" NOT NULL DEFAULT 'PENDING',
    "answers" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OnboardingStepState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectService_projectId_idx" ON "ProjectService"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectService_projectId_code_key" ON "ProjectService"("projectId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectOnboarding_projectId_key" ON "ProjectOnboarding"("projectId");

-- CreateIndex
CREATE INDEX "OnboardingStepState_onboardingId_idx" ON "OnboardingStepState"("onboardingId");

-- CreateIndex
CREATE UNIQUE INDEX "OnboardingStepState_onboardingId_stepKey_key" ON "OnboardingStepState"("onboardingId", "stepKey");

-- AddForeignKey
ALTER TABLE "ProjectService" ADD CONSTRAINT "ProjectService_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectOnboarding" ADD CONSTRAINT "ProjectOnboarding_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingStepState" ADD CONSTRAINT "OnboardingStepState_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "ProjectOnboarding"("id") ON DELETE CASCADE ON UPDATE CASCADE;
