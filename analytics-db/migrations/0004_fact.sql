-- 0004: detail tables (analytics store design §4.1–4.3, §4.5).
--
-- Every table is PARTITION BY RANGE (day), one partition per month, created by
-- analytics_meta.ensure_partitions() (0007). There is no DEFAULT partition: an
-- insert outside the existing months fails loudly.
-- `day` is the source's reporting day in the source's own time zone.
-- Primary keys lead with (client_key, source_id, day). Measures are additive and
-- NOT NULL DEFAULT 0; ratios and averages are derived at read time; distinct
-- counts are *_distinct and never summed across their grain.
-- Personal fields (LSA, CallRail, HighLevel) sit in their own nullable columns
-- so they can be nulled after 25 months (personal_nulled_at) while counts stay.
-- Grants, RLS and policies come from 0006 (analytics_meta.secure_table).

CREATE TABLE analytics_fact.gsc_query_page_day (
  client_key       int              NOT NULL,
  source_id        int              NOT NULL,
  day              date             NOT NULL,
  query_id         bigint           NOT NULL,
  page_id          bigint           NOT NULL,
  clicks           int              NOT NULL DEFAULT 0,
  impressions      int              NOT NULL DEFAULT 0,
  position_x_impr  double precision NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day, query_id, page_id)
) PARTITION BY RANGE (day);
-- SEO Fixes reads one page across days.
CREATE INDEX gsc_query_page_day_page_idx ON analytics_fact.gsc_query_page_day (client_key, source_id, page_id, day);

CREATE TABLE analytics_fact.ga_channel_day (
  client_key             int    NOT NULL,
  source_id              int    NOT NULL,
  day                    date   NOT NULL,
  channel_id             bigint NOT NULL,
  sessions               bigint NOT NULL DEFAULT 0,
  engaged_sessions       bigint NOT NULL DEFAULT 0,
  key_events             bigint NOT NULL DEFAULT 0,
  total_users_distinct   bigint NOT NULL DEFAULT 0,
  new_users_distinct     bigint NOT NULL DEFAULT 0,
  active_users_distinct  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day, channel_id)
) PARTITION BY RANGE (day);

CREATE TABLE analytics_fact.ga_source_medium_day (
  client_key            int    NOT NULL,
  source_id             int    NOT NULL,
  day                   date   NOT NULL,
  source_medium_id      bigint NOT NULL,
  sessions              bigint NOT NULL DEFAULT 0,
  engaged_sessions      bigint NOT NULL DEFAULT 0,
  key_events            bigint NOT NULL DEFAULT 0,
  total_users_distinct  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day, source_medium_id)
) PARTITION BY RANGE (day);

CREATE TABLE analytics_fact.ga_country_day (
  client_key            int    NOT NULL,
  source_id             int    NOT NULL,
  day                   date   NOT NULL,
  country_id            bigint NOT NULL,
  sessions              bigint NOT NULL DEFAULT 0,
  key_events            bigint NOT NULL DEFAULT 0,
  total_users_distinct  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day, country_id)
) PARTITION BY RANGE (day);

CREATE TABLE analytics_fact.ga_page_title_day (
  client_key            int    NOT NULL,
  source_id             int    NOT NULL,
  day                   date   NOT NULL,
  page_title_id         bigint NOT NULL,
  screen_page_views     bigint NOT NULL DEFAULT 0,
  sessions              bigint NOT NULL DEFAULT 0,
  key_events            bigint NOT NULL DEFAULT 0,
  total_users_distinct  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day, page_title_id)
) PARTITION BY RANGE (day);

CREATE TABLE analytics_fact.ga_event_day (
  client_key            int    NOT NULL,
  source_id             int    NOT NULL,
  day                   date   NOT NULL,
  event_id              bigint NOT NULL,
  event_count           bigint NOT NULL DEFAULT 0,
  key_events            bigint NOT NULL DEFAULT 0,
  total_users_distinct  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day, event_id)
) PARTITION BY RANGE (day);

CREATE TABLE analytics_fact.ads_campaign_day (
  client_key         int           NOT NULL,
  source_id          int           NOT NULL,
  day                date          NOT NULL,
  campaign_id        bigint        NOT NULL,
  cost_micros        bigint        NOT NULL DEFAULT 0,
  clicks             bigint        NOT NULL DEFAULT 0,
  impressions        bigint        NOT NULL DEFAULT 0,
  interactions       bigint        NOT NULL DEFAULT 0,
  conversions        numeric(18,4) NOT NULL DEFAULT 0,
  conversions_value  numeric(18,4) NOT NULL DEFAULT 0,
  phone_calls        bigint        NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day, campaign_id)
) PARTITION BY RANGE (day);

CREATE TABLE analytics_fact.fb_campaign_day (
  client_key         int           NOT NULL,
  source_id          int           NOT NULL,
  day                date          NOT NULL,
  campaign_id        bigint        NOT NULL,
  cost_micros        bigint        NOT NULL DEFAULT 0,   -- spend converted to micros at load
  clicks             bigint        NOT NULL DEFAULT 0,
  impressions        bigint        NOT NULL DEFAULT 0,
  leads              bigint        NOT NULL DEFAULT 0,
  conversions        numeric(18,4) NOT NULL DEFAULT 0,
  conversions_value  numeric(18,4) NOT NULL DEFAULT 0,
  reach_distinct     bigint        NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day, campaign_id)
) PARTITION BY RANGE (day);

-- One source per GBP location; metric_id from analytics_meta.metric (kind GOOGLE_GBP).
CREATE TABLE analytics_fact.gbp_metric_day (
  client_key  int      NOT NULL,
  source_id   int      NOT NULL,
  day         date     NOT NULL,
  metric_id   smallint NOT NULL,
  value       bigint   NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, source_id, day, metric_id)
) PARTITION BY RANGE (day);

-- LSA leads, partitioned by the lead's day.
CREATE TABLE analytics_fact.lsa_lead (
  client_key          int         NOT NULL,
  source_id           int         NOT NULL,
  day                 date        NOT NULL,
  lead_id             text        NOT NULL,
  created_at          timestamptz NOT NULL,
  lead_type           text,
  lead_status         text,
  category            text,
  service             text,
  charged             boolean     NOT NULL DEFAULT false,
  -- personal (nulled after 25 months)
  consumer_name       text,
  consumer_phone      text,
  consumer_email      text,
  personal_nulled_at  timestamptz,
  PRIMARY KEY (client_key, source_id, day, lead_id)
) PARTITION BY RANGE (day);

CREATE TABLE analytics_fact.lsa_lead_message (
  client_key          int         NOT NULL,
  source_id           int         NOT NULL,
  day                 date        NOT NULL,   -- the lead's day, so a lead and its messages share a partition
  lead_id             text        NOT NULL,
  message_id          text        NOT NULL,
  sent_at             timestamptz NOT NULL,
  direction           text,
  -- personal (nulled after 25 months)
  body                text,
  attachment_urls     text[],
  personal_nulled_at  timestamptz,
  PRIMARY KEY (client_key, source_id, day, lead_id, message_id)
) PARTITION BY RANGE (day);

CREATE TABLE analytics_fact.callrail_call (
  client_key          int         NOT NULL,
  source_id           int         NOT NULL,
  day                 date        NOT NULL,
  call_id             text        NOT NULL,
  started_at          timestamptz NOT NULL,
  duration_seconds    int         NOT NULL DEFAULT 0,
  answered            boolean     NOT NULL DEFAULT false,
  first_call          boolean     NOT NULL DEFAULT false,
  direction           text,
  lead_source         text,       -- tracking source / medium, not personal
  tracking_number     text,       -- the business's tracking line, not the caller's
  -- personal (nulled after 25 months)
  caller_name         text,
  caller_phone        text,
  recording_url       text,
  transcript          text,
  personal_nulled_at  timestamptz,
  PRIMARY KEY (client_key, source_id, day, call_id)
) PARTITION BY RANGE (day);

CREATE TABLE analytics_fact.ghl_call (
  client_key          int         NOT NULL,
  source_id           int         NOT NULL,
  day                 date        NOT NULL,
  call_id             text        NOT NULL,
  started_at          timestamptz NOT NULL,
  duration_seconds    int         NOT NULL DEFAULT 0,
  answered            boolean     NOT NULL DEFAULT false,
  direction           text,
  call_status         text,
  -- personal (nulled after 25 months)
  contact_name        text,
  contact_phone       text,
  personal_nulled_at  timestamptz,
  PRIMARY KEY (client_key, source_id, day, call_id)
) PARTITION BY RANGE (day);

CREATE TABLE analytics_fact.ghl_form (
  client_key          int         NOT NULL,
  source_id           int         NOT NULL,
  day                 date        NOT NULL,
  submission_id       text        NOT NULL,
  submitted_at        timestamptz NOT NULL,
  form_name           text,
  lead_source         text,
  -- personal (nulled after 25 months)
  contact_name        text,
  contact_email       text,
  contact_phone       text,
  fields              jsonb,
  personal_nulled_at  timestamptz,
  PRIMARY KEY (client_key, source_id, day, submission_id)
) PARTITION BY RANGE (day);
