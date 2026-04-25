-- Phase 2: Add embedding storage to KnowledgeChunk
-- Using JSONB instead of vector(1024) because Railway PostgreSQL 16 does not have
-- pgvector installed. Application-level cosine similarity is used for search.
-- When pgvector becomes available, migrate this column with:
--   ALTER TABLE "KnowledgeChunk" ADD COLUMN embedding_vec vector(1024);
--   UPDATE "KnowledgeChunk" SET embedding_vec = embedding::text::vector;
--   ALTER TABLE "KnowledgeChunk" DROP COLUMN embedding;
--   ALTER TABLE "KnowledgeChunk" RENAME COLUMN embedding_vec TO embedding;
--   CREATE INDEX ON "KnowledgeChunk" USING hnsw (embedding vector_cosine_ops);

ALTER TABLE "KnowledgeChunk" ADD COLUMN "embedding" JSONB;
