-- 0005: daily and monthly totals (analytics store design §4.1, §4.5, §5).
--
-- Not partitioned (single-digit millions of rows a year). One row per source and
-- day; totals come from the source's own totals request (Search Console
-- date-only, GA4 no-dimension), never from summing capped detail.
-- Grants, RLS and policies come from 0006 (analytics_meta.secure_table).

-- Search Console property totals from a date-only request (includes anonymized
-- queries; never the sum of gsc_query_page_day).
CREATE TABLE analytics_agg.gsc_day (
  client_key       int              NOT NULL,
  source_id        int              NOT NULL,
  day              date             NOT NULL,
  clicks           bigint           NOT NULL DEFAULT 0,
  impressions      bigint           NOT NULL DEFAULT 0,
  position_x_impr  double precision NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day)
);

CREATE TABLE analytics_agg.ga_day (
  client_key             int     NOT NULL,
  source_id              int     NOT NULL,
  day                    date    NOT NULL,
  sessions               bigint  NOT NULL DEFAULT 0,
  engaged_sessions       bigint  NOT NULL DEFAULT 0,
  key_events             bigint  NOT NULL DEFAULT 0,
  screen_page_views      bigint  NOT NULL DEFAULT 0,
  total_users_distinct   bigint  NOT NULL DEFAULT 0,   -- day grain only
  new_users_distinct     bigint  NOT NULL DEFAULT 0,
  active_users_distinct  bigint  NOT NULL DEFAULT 0,
  sampled                boolean NOT NULL DEFAULT false,
  thresholded            boolean NOT NULL DEFAULT false,
  PRIMARY KEY (client_key, source_id, day)
);

CREATE TABLE analytics_agg.ads_day (
  client_key         int           NOT NULL,
  source_id          int           NOT NULL,
  day                date          NOT NULL,
  cost_micros        bigint        NOT NULL DEFAULT 0,
  clicks             bigint        NOT NULL DEFAULT 0,
  impressions        bigint        NOT NULL DEFAULT 0,
  interactions       bigint        NOT NULL DEFAULT 0,
  conversions        numeric(18,4) NOT NULL DEFAULT 0,
  conversions_value  numeric(18,4) NOT NULL DEFAULT 0,
  phone_calls        bigint        NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day)
);

CREATE TABLE analytics_agg.fb_day (
  client_key         int           NOT NULL,
  source_id          int           NOT NULL,
  day                date          NOT NULL,
  cost_micros        bigint        NOT NULL DEFAULT 0,
  clicks             bigint        NOT NULL DEFAULT 0,
  impressions        bigint        NOT NULL DEFAULT 0,
  leads              bigint        NOT NULL DEFAULT 0,
  conversions        numeric(18,4) NOT NULL DEFAULT 0,
  conversions_value  numeric(18,4) NOT NULL DEFAULT 0,
  reach_distinct     bigint        NOT NULL DEFAULT 0,   -- day grain only
  PRIMARY KEY (client_key, source_id, day)
);

CREATE TABLE analytics_agg.lsa_day (
  client_key      int    NOT NULL,
  source_id       int    NOT NULL,
  day             date   NOT NULL,
  leads           bigint NOT NULL DEFAULT 0,
  charged_leads   bigint NOT NULL DEFAULT 0,
  phone_leads     bigint NOT NULL DEFAULT 0,
  message_leads   bigint NOT NULL DEFAULT 0,
  cost_micros     bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day)
);

CREATE TABLE analytics_agg.gbp_day (
  client_key           int    NOT NULL,
  source_id            int    NOT NULL,
  day                  date   NOT NULL,
  impressions_maps     bigint NOT NULL DEFAULT 0,
  impressions_search   bigint NOT NULL DEFAULT 0,
  call_clicks          bigint NOT NULL DEFAULT 0,
  website_clicks       bigint NOT NULL DEFAULT 0,
  direction_requests   bigint NOT NULL DEFAULT 0,
  conversations        bigint NOT NULL DEFAULT 0,
  bookings             bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day)
);

-- CallRail and HighLevel calls (one row per call source and day).
CREATE TABLE analytics_agg.calls_day (
  client_key        int    NOT NULL,
  source_id         int    NOT NULL,
  day               date   NOT NULL,
  calls             bigint NOT NULL DEFAULT 0,
  answered_calls    bigint NOT NULL DEFAULT 0,
  first_time_calls  bigint NOT NULL DEFAULT 0,
  duration_seconds  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day)
);

CREATE TABLE analytics_agg.forms_day (
  client_key   int    NOT NULL,
  source_id    int    NOT NULL,
  day          date   NOT NULL,
  submissions  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day)
);

-- Totals per source and month, one row per metric (analytics_meta.metric).
-- Additive metrics are the sum of the month's days; non-additive ones (GA4 users,
-- Facebook reach) come from a month-range request.
CREATE TABLE analytics_agg.source_month (
  client_key  int           NOT NULL,
  source_id   int           NOT NULL,
  month       date          NOT NULL CHECK (month = date_trunc('month', month)::date),
  metric_id   smallint      NOT NULL,
  value       numeric(20,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, month, metric_id)
);
