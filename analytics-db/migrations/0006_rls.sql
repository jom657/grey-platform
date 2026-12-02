-- 0006: grants, row-level security and policies for every client table
-- (analytics store design §7; PostgreSQL 15+ design with security_invoker views).
--
-- Applied through one helper so every table, now and in later migrations, gets
-- exactly the same treatment. Later migrations that add a client table call
--   SELECT analytics_meta.secure_table('analytics_fact.new_table');
-- schema.integration.test.ts fails if any dim/fact/agg table is missing it.
--
-- Per table (parents only; partitions get no grants, see 0001 and 0007):
--   writer  SELECT/INSERT/UPDATE/DELETE, policy writer_all (all rows)
--   reader  SELECT, policy team_read (all rows)
--   backup  SELECT, policy team_read (the backup login is also BYPASSRLS)
--   tenant  SELECT, policy tenant_read: client_key = ANY ((SELECT tenant_client_keys())::int[])
-- RLS is ENABLED and FORCED, so the owner (the migration role) reads nothing by
-- accident either; it never needs to read rows.
-- The scalar subquery around tenant_client_keys() makes Postgres evaluate it once
-- per query (an InitPlan), not once per row.

CREATE FUNCTION analytics_meta.secure_table(tbl regclass) RETURNS void
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  nsp  text;
  rel  text;
  kind "char";
  part boolean;
BEGIN
  SELECT n.nspname, c.relname, c.relkind, c.relispartition
    INTO nsp, rel, kind, part
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.oid = tbl;
  IF nsp NOT IN ('analytics_dim', 'analytics_fact', 'analytics_agg') THEN
    RAISE EXCEPTION 'secure_table: % is not in analytics_dim, analytics_fact or analytics_agg', tbl;
  END IF;
  IF kind NOT IN ('r', 'p') OR part THEN
    RAISE EXCEPTION 'secure_table: % must be a plain or partitioned parent table, not a partition', tbl;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
                  WHERE attrelid = tbl AND attname = 'client_key' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'secure_table: % has no client_key column', tbl;
  END IF;

  EXECUTE format('REVOKE ALL ON %s FROM PUBLIC, analytics_writer, analytics_reader, analytics_tenant, analytics_backup', tbl);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %s TO analytics_writer', tbl);
  EXECUTE format('GRANT SELECT ON %s TO analytics_reader, analytics_tenant, analytics_backup', tbl);

  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);

  EXECUTE format('DROP POLICY IF EXISTS tenant_read ON %s', tbl);
  EXECUTE format('DROP POLICY IF EXISTS team_read ON %s', tbl);
  EXECUTE format('DROP POLICY IF EXISTS writer_all ON %s', tbl);
  EXECUTE format(
    'CREATE POLICY tenant_read ON %s AS PERMISSIVE FOR SELECT TO analytics_tenant '
    'USING (client_key = ANY ((SELECT analytics_meta.tenant_client_keys())::int[]))', tbl);
  EXECUTE format(
    'CREATE POLICY team_read ON %s AS PERMISSIVE FOR SELECT TO analytics_reader, analytics_backup USING (true)', tbl);
  EXECUTE format(
    'CREATE POLICY writer_all ON %s AS PERMISSIVE FOR ALL TO analytics_writer USING (true) WITH CHECK (true)', tbl);
END
$$;
REVOKE ALL ON FUNCTION analytics_meta.secure_table(regclass) FROM PUBLIC;

-- Every parent table that exists now (0003–0005).
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.oid::regclass AS tbl
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('analytics_dim', 'analytics_fact', 'analytics_agg')
       AND c.relkind IN ('r', 'p')
       AND NOT c.relispartition
     ORDER BY n.nspname, c.relname
  LOOP
    PERFORM analytics_meta.secure_table(r.tbl);
  END LOOP;
END $$;
