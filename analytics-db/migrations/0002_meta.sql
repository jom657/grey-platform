-- 0002: metric registry, fetch status tables and the tenancy functions
-- (analytics store design §3, §4.3, §5, §7).
--
-- The identity views analytics_meta.client and analytics_meta.source are not
-- migrations: they live in analytics-db/views/ and are recreated on every run.
-- The tenant role gets nothing in this schema except EXECUTE on
-- tenant_client_keys() and inactive_source_keys().

-- Metric registry. `additive = false` marks distinct counts (GA4 users and the
-- like): the read layer never sums them across the grain they were fetched at.
-- metric_id is also the key of analytics_fact.gbp_metric_day and
-- analytics_agg.source_month.
CREATE TABLE analytics_meta.metric (
  metric_id   smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text     NOT NULL,   -- ClientDataSourceId.service, or a source family (CALLRAIL, GHL, FACEBOOK_ADS)
  name        text     NOT NULL,
  additive    boolean  NOT NULL,
  description text,
  UNIQUE (kind, name)
);

INSERT INTO analytics_meta.metric (kind, name, additive, description) VALUES
  ('GOOGLE_GSC', 'clicks',                 true,  'Search Console clicks'),
  ('GOOGLE_GSC', 'impressions',            true,  'Search Console impressions'),
  ('GOOGLE_GSC', 'position_x_impr',        true,  'Σ position × impressions; average position = Σ position_x_impr / Σ impressions'),
  ('GOOGLE_GA',  'sessions',               true,  'GA4 sessions'),
  ('GOOGLE_GA',  'engaged_sessions',       true,  'GA4 engaged sessions'),
  ('GOOGLE_GA',  'key_events',             true,  'GA4 key events'),
  ('GOOGLE_GA',  'screen_page_views',      true,  'GA4 views'),
  ('GOOGLE_GA',  'total_users_distinct',   false, 'GA4 totalUsers at the grain fetched'),
  ('GOOGLE_GA',  'active_users_distinct',  false, 'GA4 activeUsers at the grain fetched'),
  ('GOOGLE_GA',  'new_users_distinct',     false, 'GA4 newUsers at the grain fetched'),
  ('GOOGLE_ADS', 'cost_micros',            true,  'Google Ads / LSA cost in micros'),
  ('GOOGLE_ADS', 'clicks',                 true,  'Google Ads clicks'),
  ('GOOGLE_ADS', 'impressions',            true,  'Google Ads impressions'),
  ('GOOGLE_ADS', 'interactions',           true,  'Google Ads interactions'),
  ('GOOGLE_ADS', 'conversions',            true,  'Google Ads conversions'),
  ('GOOGLE_ADS', 'conversions_value',      true,  'Google Ads conversion value'),
  ('GOOGLE_ADS', 'phone_calls',            true,  'Google Ads phone calls'),
  ('GOOGLE_ADS', 'lsa_leads',              true,  'LSA leads'),
  ('GOOGLE_ADS', 'lsa_charged_leads',      true,  'LSA charged leads'),
  ('FACEBOOK_ADS', 'cost_micros',          true,  'Facebook Ads spend converted to micros at load'),
  ('FACEBOOK_ADS', 'clicks',               true,  'Facebook Ads clicks'),
  ('FACEBOOK_ADS', 'impressions',          true,  'Facebook Ads impressions'),
  ('FACEBOOK_ADS', 'conversions',          true,  'Facebook Ads conversions'),
  ('FACEBOOK_ADS', 'conversions_value',    true,  'Facebook Ads conversion value'),
  ('FACEBOOK_ADS', 'leads',                true,  'Facebook Ads leads'),
  ('FACEBOOK_ADS', 'reach_distinct',       false, 'Facebook Ads reach at the grain fetched'),
  ('GOOGLE_GBP', 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',   true, 'GBP performance daily metric'),
  ('GOOGLE_GBP', 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH', true, 'GBP performance daily metric'),
  ('GOOGLE_GBP', 'BUSINESS_IMPRESSIONS_MOBILE_MAPS',    true, 'GBP performance daily metric'),
  ('GOOGLE_GBP', 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',  true, 'GBP performance daily metric'),
  ('GOOGLE_GBP', 'BUSINESS_CONVERSATIONS',              true, 'GBP performance daily metric'),
  ('GOOGLE_GBP', 'BUSINESS_DIRECTION_REQUESTS',         true, 'GBP performance daily metric'),
  ('GOOGLE_GBP', 'CALL_CLICKS',                         true, 'GBP performance daily metric'),
  ('GOOGLE_GBP', 'WEBSITE_CLICKS',                      true, 'GBP performance daily metric'),
  ('GOOGLE_GBP', 'BUSINESS_BOOKINGS',                   true, 'GBP performance daily metric'),
  ('GOOGLE_GBP', 'BUSINESS_FOOD_ORDERS',                true, 'GBP performance daily metric'),
  ('GOOGLE_GBP', 'BUSINESS_FOOD_MENU_CLICKS',           true, 'GBP performance daily metric'),
  ('CALLRAIL',   'calls',                  true,  'CallRail calls'),
  ('CALLRAIL',   'answered_calls',         true,  'CallRail answered calls'),
  ('CALLRAIL',   'first_time_calls',       true,  'CallRail first-time callers'),
  ('CALLRAIL',   'duration_seconds',       true,  'CallRail talk time'),
  ('GHL',        'calls',                  true,  'HighLevel calls'),
  ('GHL',        'answered_calls',         true,  'HighLevel answered calls'),
  ('GHL',        'duration_seconds',       true,  'HighLevel talk time'),
  ('GHL',        'form_submissions',       true,  'HighLevel form submissions');

-- One row per fetch job (and per client deletion, design §7). source_id is null
-- only for client-level runs such as a deletion.
CREATE TABLE analytics_meta.fetch_run (
  client_key    int         NOT NULL,
  run_id        bigint      GENERATED ALWAYS AS IDENTITY,
  source_id     int,
  job_id        text,
  run_kind      text        NOT NULL CHECK (run_kind IN ('nightly', 'weekly', 'backfill', 'manual', 'delete')),
  window_start  date,
  window_end    date,
  status        text        NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
  rows_loaded   bigint,
  error         text,
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  PRIMARY KEY (client_key, run_id),
  CHECK (window_end IS NULL OR window_start IS NULL OR window_end >= window_start)
);
CREATE INDEX fetch_run_source_started_idx ON analytics_meta.fetch_run (client_key, source_id, started_at DESC);

-- Per-source high-water marks.
CREATE TABLE analytics_meta.source_watermark (
  client_key       int         NOT NULL,
  source_id        int         NOT NULL,
  loaded_through   date,
  backfilled_from  date,
  last_success_at  timestamptz,
  last_attempt_at  timestamptz,
  last_error       text,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_key, source_id)
);

-- Loaded days (design §5 "missing vs zero"): a day without a row reports "no
-- data"; a loaded day with no activity has explicit zeros in the fact tables.
CREATE TABLE analytics_meta.source_day_status (
  client_key   int         NOT NULL,
  source_id    int         NOT NULL,
  day          date        NOT NULL,
  loaded_at    timestamptz NOT NULL DEFAULT now(),
  run_id       bigint,
  data_final   boolean     NOT NULL DEFAULT true,   -- Search Console dataState, GA4 freshness
  sampled      boolean     NOT NULL DEFAULT false,  -- GA4 quality flags
  thresholded  boolean     NOT NULL DEFAULT false,
  other_row    boolean     NOT NULL DEFAULT false,  -- GA4 returned an "(other)" row
  PRIMARY KEY (client_key, source_id, day)
);

GRANT SELECT ON analytics_meta.metric TO analytics_writer, analytics_reader;
GRANT SELECT, INSERT, UPDATE, DELETE
   ON analytics_meta.fetch_run, analytics_meta.source_watermark, analytics_meta.source_day_status
   TO analytics_writer;
GRANT SELECT
   ON analytics_meta.fetch_run, analytics_meta.source_watermark, analytics_meta.source_day_status
   TO analytics_reader;

-- Tenancy (design §7): the current agency's client keys, from the app tables.
-- SECURITY DEFINER so the tenant role can call it without reading the app
-- tables or the identity views. search_path pinned (pg_temp last, so a temp
-- object can never shadow anything) and every name schema-qualified.
-- An unset app.agency_key raises; '' raises on the int cast: missing context
-- fails closed. Called as `client_key = ANY ((SELECT ...)::int[])` so it runs once per
-- query, not once per row.
CREATE FUNCTION analytics_meta.tenant_client_keys() RETURNS int[]
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce(array_agg(c."analyticsKey"), '{}')
    FROM public."ClientAccount" c
    JOIN public."Agency" a ON a.id = c."agencyId"
   WHERE a."analyticsKey" = pg_catalog.current_setting('app.agency_key')::int
$$;
REVOKE ALL ON FUNCTION analytics_meta.tenant_client_keys() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics_meta.tenant_client_keys() TO analytics_tenant;

-- Inactive sources (ClientDataSourceId.active = false), so client-level api views
-- can skip them without the caller reading the app tables. Returns integer keys
-- only (no ids, names or owners); inactive sources are few, so the array stays
-- small. Used as `source_id <> ALL ((SELECT ...)::int[])`.
CREATE FUNCTION analytics_meta.inactive_source_keys() RETURNS int[]
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce(array_agg(i."analyticsKey"), '{}')
    FROM public."ClientDataSourceId" i
   WHERE NOT i.active
$$;
REVOKE ALL ON FUNCTION analytics_meta.inactive_source_keys() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics_meta.inactive_source_keys() TO analytics_tenant, analytics_reader;
