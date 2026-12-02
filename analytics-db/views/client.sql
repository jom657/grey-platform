-- analytics_meta.client: client and agency identity read straight from the app
-- tables (analytics store design §3). Nothing is copied, so moving a client to
-- another agency (one UPDATE "ClientAccount") changes what every analytics
-- reader sees immediately.
--
-- Recreated by analytics-db/migrate.ts after the analytics migrations, and dropped
-- by prisma/deploy-migrate.ts before `prisma migrate deploy` (Postgres refuses to
-- alter a column a view depends on). Keep the column list explicit: never `*`.
-- Writer and team reader only; the tenant role must never read this view
-- (it would see every agency's keys). Nothing in analytics_api may depend on it.
CREATE VIEW analytics_meta.client WITH (security_barrier = true) AS
SELECT c."analyticsKey"  AS client_key,
       a."analyticsKey"  AS agency_key,
       c.id              AS client_id,
       a.id              AS agency_id,
       c.status::text    AS status
  FROM public."ClientAccount" c
  JOIN public."Agency" a ON a.id = c."agencyId";

-- 0001's default privileges give analytics_backup SELECT on new relations in
-- analytics_meta, views included; take it back (pg_dump doesn't read views).
REVOKE ALL ON analytics_meta.client FROM PUBLIC, analytics_backup, analytics_tenant;
GRANT SELECT ON analytics_meta.client TO analytics_writer, analytics_reader;
