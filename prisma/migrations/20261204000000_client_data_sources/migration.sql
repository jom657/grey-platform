-- B1: per-client logins and data sources (ClientConnection, ClientDataSource,
-- ClientDataSourceId) and the stable integer analytics keys, plus a backfill of the
-- ids clients already carry (ClientAccount.gbpLocationIds, lsaCustomerId, GbpLocationLink).
-- The old columns stay; readers move over in later tasks.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "Agency" ADD COLUMN     "analyticsKey" SERIAL NOT NULL;

-- AlterTable
ALTER TABLE "ClientAccount" ADD COLUMN     "analyticsKey" SERIAL NOT NULL;

-- CreateTable
CREATE TABLE "ClientConnection" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "secretsEnc" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CONNECTED',
    "lastError" TEXT,
    "accountEmail" TEXT,
    "oauthClientId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientDataSource" (
    "id" TEXT NOT NULL,
    "clientAccountId" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "pinned" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientDataSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientDataSourceId" (
    "id" TEXT NOT NULL,
    "dataSourceId" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "label" TEXT,
    "analyticsKey" SERIAL NOT NULL,
    "timeZone" TEXT,
    "currency" TEXT,
    "searchType" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientDataSourceId_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClientConnection_clientAccountId_service_key" ON "ClientConnection"("clientAccountId", "service");

-- CreateIndex
CREATE UNIQUE INDEX "ClientDataSource_clientAccountId_service_key" ON "ClientDataSource"("clientAccountId", "service");

-- CreateIndex
CREATE UNIQUE INDEX "ClientDataSource_id_service_key" ON "ClientDataSource"("id", "service");

-- CreateIndex
CREATE UNIQUE INDEX "ClientDataSourceId_analyticsKey_key" ON "ClientDataSourceId"("analyticsKey");

-- CreateIndex
CREATE INDEX "ClientDataSourceId_dataSourceId_service_idx" ON "ClientDataSourceId"("dataSourceId", "service");

-- CreateIndex
CREATE UNIQUE INDEX "ClientDataSourceId_service_externalId_key" ON "ClientDataSourceId"("service", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "Agency_analyticsKey_key" ON "Agency"("analyticsKey");

-- CreateIndex
CREATE UNIQUE INDEX "ClientAccount_analyticsKey_key" ON "ClientAccount"("analyticsKey");

-- AddForeignKey
ALTER TABLE "ClientConnection" ADD CONSTRAINT "ClientConnection_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientDataSource" ADD CONSTRAINT "ClientDataSource_clientAccountId_fkey" FOREIGN KEY ("clientAccountId") REFERENCES "ClientAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientDataSourceId" ADD CONSTRAINT "ClientDataSourceId_dataSourceId_service_fkey" FOREIGN KEY ("dataSourceId", "service") REFERENCES "ClientDataSource"("id", "service") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill ---------------------------------------------------------------------
-- Service strings: GOOGLE_GBP for GBP locations, GOOGLE_ADS for the LSA/Ads customer
-- (the string src/lib/agencies/google-oauth.ts and AgencyConnection use for LSA).
-- GBP ids are stored as the bare location id (what agencyForGbpLocation matches on),
-- LSA ids as digits only (what agencyForLsaCustomer matches on).
CREATE TEMP TABLE _b1_candidates AS
SELECT c.id AS "clientAccountId", c."createdAt" AS "clientCreatedAt", 'GOOGLE_GBP'::text AS service,
       CASE WHEN t.tok ~ 'locations/[^/:?]+' THEN substring(t.tok from 'locations/([^/:?]+)') ELSE t.tok END AS "externalId",
       NULL::text AS label
FROM "ClientAccount" c
CROSS JOIN LATERAL (SELECT btrim(x) AS tok FROM unnest(string_to_array(coalesce(c."gbpLocationIds", ''), ',')) AS x) t
WHERE t.tok <> ''
UNION ALL
SELECT c.id, c."createdAt", 'GOOGLE_GBP',
       CASE WHEN btrim(l."locationName") ~ 'locations/[^/:?]+' THEN substring(btrim(l."locationName") from 'locations/([^/:?]+)') ELSE btrim(l."locationName") END,
       l.title
FROM "GbpLocationLink" l JOIN "ClientAccount" c ON c.id = l."clientAccountId"
WHERE btrim(l."locationName") <> ''
UNION ALL
SELECT c.id, c."createdAt", 'GOOGLE_ADS',
       regexp_replace(t.tok, '\D', '', 'g'),
       NULL
FROM "ClientAccount" c
CROSS JOIN LATERAL (SELECT btrim(x) AS tok FROM unnest(string_to_array(coalesce(c."lsaCustomerId", ''), ',')) AS x) t
WHERE regexp_replace(t.tok, '\D', '', 'g') <> '';

-- One winner per (service, externalId): the earliest client by createdAt, then id.
-- (Skips ids already recorded, so this section can be re-run.)
CREATE TEMP TABLE _b1_winners AS
SELECT DISTINCT ON (service, "externalId") "clientAccountId", service, "externalId", label
FROM _b1_candidates cand
WHERE NOT EXISTS (SELECT 1 FROM "ClientDataSourceId" x WHERE x.service = cand.service AND x."externalId" = cand."externalId")
ORDER BY service, "externalId", "clientCreatedAt", "clientAccountId", label NULLS LAST;

-- A second client claiming an id keeps nothing; say so rather than fail.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT cand.service, cand."externalId", cand."clientAccountId" AS skipped, w."clientAccountId" AS kept
    FROM _b1_candidates cand
    JOIN _b1_winners w ON w.service = cand.service AND w."externalId" = cand."externalId"
    WHERE cand."clientAccountId" <> w."clientAccountId"
  LOOP
    RAISE NOTICE 'B1 backfill conflict: % % claimed by client % (skipped), kept by client %', r.service, r."externalId", r.skipped, r.kept;
  END LOOP;
END $$;

INSERT INTO "ClientDataSource" (id, "clientAccountId", service, "updatedAt")
SELECT gen_random_uuid()::text, "clientAccountId", service, now()
FROM (SELECT DISTINCT "clientAccountId", service FROM _b1_winners) d
ON CONFLICT ("clientAccountId", service) DO NOTHING;

INSERT INTO "ClientDataSourceId" (id, "dataSourceId", service, "externalId", label, "updatedAt")
SELECT gen_random_uuid()::text, ds.id, w.service, w."externalId", w.label, now()
FROM _b1_winners w
JOIN "ClientDataSource" ds ON ds."clientAccountId" = w."clientAccountId" AND ds.service = w.service;

DROP TABLE _b1_winners;
DROP TABLE _b1_candidates;
