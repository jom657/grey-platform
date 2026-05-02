-- CreateEnum
CREATE TYPE "DocProcessingStage" AS ENUM ('EXTRACTING', 'CHUNKING', 'EMBEDDING', 'STORING');

-- AlterTable
ALTER TABLE "KnowledgeDocument" ADD COLUMN     "chunksEmbedded" INTEGER,
ADD COLUMN     "processingStage" "DocProcessingStage";
