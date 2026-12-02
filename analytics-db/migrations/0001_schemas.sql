-- 0001: analytics schemas and their grants (analytics store design §2, §3, §7).
--
-- Runs as the migration role, which owns these schemas. It never creates roles:
-- the NOLOGIN group roles and the per-environment login roles come from
-- analytics-db/bootstrap-roles.sql, run once by a superuser (analytics-db/README.md).
-- Every grant names a group role, so the same file works in every environment.

DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(r, ', ') INTO missing
    FROM unnest(ARRAY['analytics_writer', 'analytics_reader', 'analytics_tenant', 'analytics_backup']) AS r
   WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'analytics roles missing (%): a superuser must run analytics-db/bootstrap-roles.sql first (analytics-db/README.md)', missing;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS analytics_meta;  -- identity views, fetch status, ledger, tenancy function
CREATE SCHEMA IF NOT EXISTS analytics_dim;   -- per-client dictionaries (queries, pages, campaigns)
CREATE SCHEMA IF NOT EXISTS analytics_fact;  -- detail, monthly partitions
CREATE SCHEMA IF NOT EXISTS analytics_agg;   -- daily / monthly totals
CREATE SCHEMA IF NOT EXISTS analytics_api;   -- security_invoker views read by the app

REVOKE ALL ON SCHEMA analytics_meta, analytics_dim, analytics_fact, analytics_agg, analytics_api FROM PUBLIC;

-- Fetch worker: writes dim/fact/agg and the meta status tables. No access to
-- analytics_api (it loads data; it never serves reads).
GRANT USAGE ON SCHEMA analytics_meta, analytics_dim, analytics_fact, analytics_agg TO analytics_writer;

-- Platform team reads.
GRANT USAGE ON SCHEMA analytics_meta, analytics_dim, analytics_fact, analytics_agg, analytics_api TO analytics_reader;

-- Agency-triggered reads, subject to RLS. USAGE on analytics_meta only so it can
-- call analytics_meta.tenant_client_keys(); it gets no SELECT on anything there.
-- USAGE on dim/fact/agg because analytics_api views are security_invoker
-- (checked as the caller); table access comes from parent-table grants plus RLS.
GRANT USAGE ON SCHEMA analytics_meta, analytics_dim, analytics_fact, analytics_agg, analytics_api TO analytics_tenant;

-- pg_dump (the backup login is BYPASSRLS; read-only).
GRANT USAGE ON SCHEMA analytics_meta, analytics_dim, analytics_fact, analytics_agg, analytics_api TO analytics_backup;
GRANT SELECT ON analytics_meta.migrations TO analytics_backup;

-- Default privileges for tables the migration role (and ensure_partitions, which
-- runs as it) creates here: nobody but the backup role gets anything, so a new
-- monthly partition is never directly readable or writable by the writer,
-- reader or tenant. They reach data through grants on parent tables only.
-- The backup role needs SELECT on leaf partitions and sequences because
-- pg_dump copies each leaf separately.
ALTER DEFAULT PRIVILEGES IN SCHEMA analytics_meta, analytics_dim, analytics_fact, analytics_agg
  GRANT SELECT ON TABLES TO analytics_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA analytics_meta, analytics_dim, analytics_fact, analytics_agg
  GRANT SELECT ON SEQUENCES TO analytics_backup;
-- Functions default to EXECUTE for PUBLIC and a per-schema default can't revoke
-- that, so every analytics function migration revokes it explicitly
-- (REVOKE ALL ON FUNCTION ... FROM PUBLIC), as design §7 does for tenant_client_keys().
