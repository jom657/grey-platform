-- B3 review: a grey Ads link must be accepted before the account runs, and a
-- mistyped id can be released (renamed) so the real owner can add it.
ALTER TABLE "ClientDataSourceId" ADD COLUMN "linkStatus" TEXT;
ALTER TABLE "ClientDataSourceId" ADD COLUMN "linkCheckedAt" TIMESTAMP(3);
ALTER TABLE "ClientDataSourceId" ADD COLUMN "releasedAt" TIMESTAMP(3);
