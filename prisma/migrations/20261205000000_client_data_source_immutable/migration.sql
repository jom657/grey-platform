SET lock_timeout = '5s';

-- C2: a connected property (ClientDataSourceId) is an immutable identity
-- (analytics store design §3). Analytics fact rows carry its analyticsKey as
-- source_id together with its client's client_key, so the row is never
-- hard-deleted (set active = false instead) and never moved to another client.
--
-- Deleting the client is still allowed: ClientAccount → ClientDataSource →
-- ClientDataSourceId cascade, and by the time the cascade reaches a child its
-- parent row is already gone, which is how the guards recognise it. The
-- client's analytics rows are removed by the client-deletion job.
--
-- ClientDataSource is guarded too, since moving or deleting it would move or
-- delete every id under it.

CREATE FUNCTION client_data_source_id_guard() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  old_client text;
  new_client text;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ClientDataSourceId rows are never deleted (set active = false)'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'DELETE' THEN
    -- Allowed only as part of deleting its data source (itself guarded below).
    IF EXISTS (SELECT 1 FROM "ClientDataSource" WHERE id = OLD."dataSourceId") THEN
      RAISE EXCEPTION 'ClientDataSourceId % is never deleted (set active = false)', OLD.id
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  -- UPDATE: the data source may change only within the same client.
  IF NEW."dataSourceId" IS DISTINCT FROM OLD."dataSourceId" THEN
    SELECT "clientAccountId" INTO old_client FROM "ClientDataSource" WHERE id = OLD."dataSourceId";
    SELECT "clientAccountId" INTO new_client FROM "ClientDataSource" WHERE id = NEW."dataSourceId";
    -- old_client is null only when the parent's id itself was renamed (ON UPDATE
    -- CASCADE); the parent guard has already checked its client didn't change.
    IF old_client IS NOT NULL AND old_client IS DISTINCT FROM new_client THEN
      RAISE EXCEPTION 'ClientDataSourceId % can''t move to another client (add a new source instead)', OLD.id
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;

CREATE TRIGGER trg_client_data_source_id_guard
  BEFORE UPDATE OR DELETE ON "ClientDataSourceId"
  FOR EACH ROW EXECUTE FUNCTION client_data_source_id_guard();

CREATE TRIGGER trg_client_data_source_id_no_truncate
  BEFORE TRUNCATE ON "ClientDataSourceId"
  FOR EACH STATEMENT EXECUTE FUNCTION client_data_source_id_guard();

CREATE FUNCTION client_data_source_guard() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ClientDataSource rows with ids are never deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- Only rows that own ids matter, and only while their client still exists
  -- (a missing client means this is the client-deletion cascade or a client id rename).
  IF NOT EXISTS (SELECT 1 FROM "ClientDataSourceId" WHERE "dataSourceId" = OLD.id)
     OR NOT EXISTS (SELECT 1 FROM "ClientAccount" WHERE id = OLD."clientAccountId") THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ClientDataSource % has ids and is never deleted while its client exists', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."clientAccountId" IS DISTINCT FROM OLD."clientAccountId" THEN
    RAISE EXCEPTION 'ClientDataSource % has ids and can''t move to another client', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$fn$;

CREATE TRIGGER trg_client_data_source_guard
  BEFORE UPDATE OF "clientAccountId" OR DELETE ON "ClientDataSource"
  FOR EACH ROW EXECUTE FUNCTION client_data_source_guard();

CREATE TRIGGER trg_client_data_source_no_truncate
  BEFORE TRUNCATE ON "ClientDataSource"
  FOR EACH STATEMENT EXECUTE FUNCTION client_data_source_guard();
