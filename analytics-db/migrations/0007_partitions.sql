-- 0007: monthly partitions (analytics store design §4.1, §8).
--
-- analytics_meta.ensure_partitions() creates, for every partitioned parent in
-- analytics_fact, the current month plus 3 ahead (UTC), skipping months that
-- already exist. Run daily by the analytics scheduler (as the writer) and at the
-- end of this migration. Pass p_from to also create earlier months for a
-- backfill (at most 24 months back; retention keeps 16).
--
-- Each leaf gets the per-leaf storage settings the parent can't carry
-- (fillfactor 100: rows are inserted, never updated in place except personal-
-- field nulling; insert-tuned autovacuum so new months are vacuumed and
-- analyzed while they fill).
--
-- SECURITY DEFINER, so leaves are always created by and owned by the migration
-- role (the function's owner), whichever role calls it. Grants are set
-- explicitly instead of relying on 0001's default privileges: the backup role
-- gets SELECT (pg_dump copies each leaf); the writer, reader and tenant get
-- nothing on a leaf, they reach rows only through the parent (grants + RLS).
-- No DEFAULT partition is ever created.

CREATE FUNCTION analytics_meta.ensure_partitions(p_from date DEFAULT NULL) RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  cur_month  date := date_trunc('month', (now() AT TIME ZONE 'UTC'))::date;
  first_m    date;
  last_m     date := (cur_month + interval '3 months')::date;
  m          date;
  parent     record;
  leaf       text;
  created    int := 0;
BEGIN
  IF p_from IS NOT NULL AND p_from < (cur_month - interval '24 months')::date THEN
    RAISE EXCEPTION 'ensure_partitions: p_from % is more than 24 months back', p_from;
  END IF;
  first_m := least(cur_month, date_trunc('month', coalesce(p_from, cur_month))::date);

  -- One run at a time (the daily job and a backfill may overlap).
  PERFORM pg_advisory_xact_lock(hashtext('analytics_meta.ensure_partitions'));

  FOR parent IN
    SELECT c.relname
      FROM pg_partitioned_table pt
      JOIN pg_class c ON c.oid = pt.partrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'analytics_fact' AND NOT c.relispartition
     ORDER BY c.relname
  LOOP
    m := first_m;
    WHILE m <= last_m LOOP
      leaf := parent.relname || '_p' || to_char(m, 'YYYYMM');
      IF to_regclass(format('analytics_fact.%I', leaf)) IS NULL THEN
        EXECUTE format(
          'CREATE TABLE analytics_fact.%I PARTITION OF analytics_fact.%I '
          'FOR VALUES FROM (%L) TO (%L) '
          'WITH (fillfactor = 100, '
          'autovacuum_vacuum_insert_scale_factor = 0.02, autovacuum_vacuum_insert_threshold = 10000, '
          'autovacuum_analyze_scale_factor = 0.02, autovacuum_analyze_threshold = 10000)',
          leaf, parent.relname, m, (m + interval '1 month')::date);
        EXECUTE format('REVOKE ALL ON analytics_fact.%I FROM PUBLIC, analytics_writer, analytics_reader, analytics_tenant', leaf);
        EXECUTE format('GRANT SELECT ON analytics_fact.%I TO analytics_backup', leaf);
        created := created + 1;
      END IF;
      m := (m + interval '1 month')::date;
    END LOOP;
  END LOOP;
  RETURN created;
END
$$;
REVOKE ALL ON FUNCTION analytics_meta.ensure_partitions(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics_meta.ensure_partitions(date) TO analytics_writer;

SELECT analytics_meta.ensure_partitions();
