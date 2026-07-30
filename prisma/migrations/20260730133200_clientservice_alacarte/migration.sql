-- À-la-carte reorg: remap existing ClientService rows to the site-taxonomy
-- groups, then swap the unique key to include packageKey. The enum values
-- PACKAGES/AUTOMATION were added in the prior migration (committed separately,
-- so they are usable here).

-- Marketing Packages (bundles) move out of SEO/WEB into the PACKAGES group.
UPDATE "ClientService" SET "code" = 'PACKAGES'
  WHERE "code" = 'SEO' AND "packageKey" IN ('foundation', 'maps-domination', 'omni-presence');
UPDATE "ClientService" SET "code" = 'PACKAGES'
  WHERE "code" = 'WEB' AND "packageKey" IN ('brand-foundation', 'brand-story', 'logo-design');

-- Paid Ads: rename pay-per-click -> google-ads; backfill legacy null ADS rows.
UPDATE "ClientService" SET "packageKey" = 'google-ads'
  WHERE "code" = 'ADS' AND ("packageKey" = 'pay-per-click' OR "packageKey" IS NULL);

-- SEO à-la-carte: legacy null SEO rows become Local SEO.
UPDATE "ClientService" SET "packageKey" = 'local-seo'
  WHERE "code" = 'SEO' AND "packageKey" IS NULL;

-- Dedup any collisions the remap may have produced, keeping the oldest row
-- (min createdAt, then min id) per (clientAccountId, code, packageKey).
DELETE FROM "ClientService" a USING "ClientService" b
WHERE a."clientAccountId" = b."clientAccountId"
  AND a."code" = b."code"
  AND a."packageKey" IS NOT DISTINCT FROM b."packageKey"
  AND (a."createdAt" > b."createdAt" OR (a."createdAt" = b."createdAt" AND a."id" > b."id"));

-- Swap the unique key: one-package-per-category -> a set of offerings.
DROP INDEX "ClientService_clientAccountId_code_key";
CREATE UNIQUE INDEX "ClientService_clientAccountId_code_packageKey_key"
  ON "ClientService"("clientAccountId", "code", "packageKey");
