-- 0009: fetch_run.status gains 'skipped' (Phase C review I-5).
--
-- A window that wasn't fetched because the login refused it (not_connected,
-- broken, feature_off, or this property refused on a shared login) is not a
-- failure of the pipeline: it is recorded once per window as 'skipped', with
-- the reason in `error`, so a "fetch failing" view or alert built on fetch_run
-- doesn't count it as broken.

ALTER TABLE analytics_meta.fetch_run DROP CONSTRAINT fetch_run_status_check;
ALTER TABLE analytics_meta.fetch_run
  ADD CONSTRAINT fetch_run_status_check CHECK (status IN ('running', 'succeeded', 'failed', 'skipped'));
