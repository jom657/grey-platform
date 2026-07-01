-- CreateTable
CREATE TABLE "ServicePackageConfig" (
    "id" TEXT NOT NULL,
    "code" "ServiceCode" NOT NULL,
    "packageKey" TEXT NOT NULL,
    "templateIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "driveTemplateFolderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ServicePackageConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ServicePackageConfig_code_packageKey_key" ON "ServicePackageConfig"("code", "packageKey");

-- AlterTable
ALTER TABLE "ProjectService" ADD COLUMN "provisionedAt" TIMESTAMP(3);
