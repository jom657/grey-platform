-- pgvector extension already enabled by superuser (postgres)
-- Replace JSONB embedding column with proper vector(1024) type
ALTER TABLE "KnowledgeChunk" DROP COLUMN IF EXISTS "embedding";
ALTER TABLE "KnowledgeChunk" ADD COLUMN "embedding" vector(1024);

-- HNSW index for fast cosine similarity search
CREATE INDEX ON "KnowledgeChunk" USING hnsw (embedding vector_cosine_ops);
