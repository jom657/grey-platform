SET lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS extensions;

-- pgvector already lives in the "extensions" schema; keep pg_trgm beside it.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- Raw-SQL objects Prisma cannot model; registered in prisma/raw-objects.ts.
CREATE INDEX "Project_name_trgm_idx" ON "Project" USING GIN ("name" extensions.gin_trgm_ops);
CREATE INDEX "ProjectTemplate_name_trgm_idx" ON "ProjectTemplate" USING GIN ("name" extensions.gin_trgm_ops);
CREATE INDEX "EmailTemplate_name_trgm_idx" ON "EmailTemplate" USING GIN ("name" extensions.gin_trgm_ops);
