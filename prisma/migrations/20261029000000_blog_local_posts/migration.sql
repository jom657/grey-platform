-- Blog parity phase 1: twice weekly cadence, LOCAL post kind, per-client local areas.
ALTER TYPE "BlogCadence" ADD VALUE 'TWICE_WEEKLY';

CREATE TYPE "BlogPostKind" AS ENUM ('AUTHORITY', 'LOCAL');

ALTER TABLE "BlogPost" ADD COLUMN "kind" "BlogPostKind" NOT NULL DEFAULT 'AUTHORITY',
ADD COLUMN "localArea" TEXT;

ALTER TABLE "BlogAutomationConfig" ADD COLUMN "localAreas" TEXT[] DEFAULT ARRAY[]::TEXT[];
