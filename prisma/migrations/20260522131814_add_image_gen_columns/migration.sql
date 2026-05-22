-- AlterTable
ALTER TABLE "Agent" ADD COLUMN     "enableImageGen" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "imageModelOverride" TEXT,
ADD COLUMN     "imageProviderOverride" "AiProvider";

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "aiImagesDriveFolderId" TEXT;

-- AlterTable
ALTER TABLE "SystemSettings" ADD COLUMN     "aiImagesDriveParentFolderId" TEXT,
ADD COLUMN     "defaultImageModel" TEXT NOT NULL DEFAULT 'gemini-2.5-flash-image',
ADD COLUMN     "defaultImageProvider" "AiProvider" NOT NULL DEFAULT 'GOOGLE';
