-- schema.prisma already says DATAFORSEO; the original migration set MCP_SCRAPER.
-- Brings migrations back in line so the CI drift check passes.
ALTER TABLE "SystemSettings" ALTER COLUMN "defaultSerpProvider" SET DEFAULT 'DATAFORSEO';
