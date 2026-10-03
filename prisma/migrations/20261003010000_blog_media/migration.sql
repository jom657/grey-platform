-- AlterTable
ALTER TABLE "BlogAutomationConfig" ADD COLUMN     "youtubeChannel" TEXT;

-- AlterTable
ALTER TABLE "BlogPost" ADD COLUMN     "media" JSONB;
