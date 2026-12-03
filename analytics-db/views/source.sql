-- analytics_meta.source: one row per connected property (ClientDataSourceId),
-- with the client it belongs to (analytics store design §3). source_id is the
-- key every fact and aggregate row carries.
--
-- Same lifecycle and grants as client.sql: recreated by analytics-db/migrate.ts,
-- dropped by prisma/deploy-migrate.ts around `prisma migrate deploy`. Explicit
-- columns only; writer and team reader only, never the tenant role.
CREATE VIEW analytics_meta.source WITH (security_barrier = true) AS
SELECT i."analyticsKey"  AS source_id,
       c."analyticsKey"  AS client_key,
       i.service         AS kind,
       i."externalId"    AS external_id,
       i.label           AS label,
       i."timeZone"      AS time_zone,
       i.currency        AS currency,
       i."searchType"    AS search_type,
       i.active          AS active,
       i.id              AS source_row_id,
       d.id              AS data_source_id
  FROM public."ClientDataSourceId" i
  JOIN public."ClientDataSource" d ON d.id = i."dataSourceId"
  JOIN public."ClientAccount" c ON c.id = d."clientAccountId";

-- 0001's default privileges give analytics_backup SELECT on new relations in
-- analytics_meta, views included; take it back (pg_dump doesn't read views).
REVOKE ALL ON analytics_meta.source FROM PUBLIC, analytics_backup, analytics_tenant;
GRANT SELECT ON analytics_meta.source TO analytics_writer, analytics_reader;
