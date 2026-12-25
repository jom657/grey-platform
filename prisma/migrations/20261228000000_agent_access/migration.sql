-- One agent, two access levels: every chat is AGENCY (the agency's own) or TEAM (our team's), and its
-- work copies it. No default on purpose: a write that forgets it fails instead of showing an agency a
-- team chat. Table names carry no schema: the migration's test runs this file in a scratch schema.

-- CreateEnum
CREATE TYPE "AgentAccess" AS ENUM ('AGENCY', 'TEAM');

-- AlterTable (nullable until the backfill below is done)
ALTER TABLE "AgentChat" ADD COLUMN "access" "AgentAccess";

ALTER TABLE "AgentDeliverable" ADD COLUMN "access" "AgentAccess";

ALTER TABLE "AgentProposal" ADD COLUMN "access" "AgentAccess",
ADD COLUMN "wentLiveAt" TIMESTAMP(3);

ALTER TABLE "AgentUsage" ADD COLUMN "teamImages" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "teamDataSpendUsd" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- Chats an agency user made are the agency's. Every other one (our team's, or a deleted user's) is TEAM.
UPDATE "AgentChat" c SET "access" = 'AGENCY'
FROM "User" u
WHERE u."id" = c."createdById" AND u."role" = 'AGENCY';

UPDATE "AgentChat" SET "access" = 'TEAM' WHERE "access" IS NULL;

-- Work copies its chat; work whose chat is gone is TEAM.
UPDATE "AgentDeliverable" d SET "access" = c."access"
FROM "AgentChat" c
WHERE c."id" = d."chatId";

UPDATE "AgentDeliverable" SET "access" = 'TEAM' WHERE "access" IS NULL;

UPDATE "AgentProposal" p SET "access" = c."access"
FROM "AgentChat" c
WHERE c."id" = p."chatId";

UPDATE "AgentProposal" SET "access" = 'TEAM' WHERE "access" IS NULL;

-- Finished actions that changed something live. Drafts, files and SEO fixes never count.
UPDATE "AgentProposal" SET "wentLiveAt" = "finishedAt"
WHERE "status" = 'DONE'
  AND "actionKind" IN ('gbp_post', 'gbp_review_reply', 'social_post', 'gbp_profile_update');

-- Old sessions belong to another agent and, for team chats, another folder. The next message sends the
-- chat history anyway.
UPDATE "AgentChat" SET "sidecarSessionId" = NULL WHERE "sidecarSessionId" IS NOT NULL;

-- AlterTable
ALTER TABLE "AgentChat" ALTER COLUMN "access" SET NOT NULL;

ALTER TABLE "AgentDeliverable" ALTER COLUMN "access" SET NOT NULL;

ALTER TABLE "AgentProposal" ALTER COLUMN "access" SET NOT NULL;
