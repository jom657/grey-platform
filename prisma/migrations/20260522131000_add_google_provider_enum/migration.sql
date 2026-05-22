-- AlterEnum
-- Postgres requires enum value additions to be committed in their own
-- transaction before they can be referenced in DEFAULT clauses or column
-- definitions. Splitting this out keeps the follow-up migration able to
-- reference GOOGLE as a default value.
ALTER TYPE "AiProvider" ADD VALUE 'GOOGLE';
