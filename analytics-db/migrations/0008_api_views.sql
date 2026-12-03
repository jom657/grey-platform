-- 0008: analytics_api, the read surface (analytics store design §4.5, §7).
--
-- Every view that exposes client rows is security_invoker = true: permissions
-- and RLS are checked as the caller, so the tenant role sees only its agency's
-- clients (tenant_read policies, 0006) and the team reader sees everything.
-- Explicit columns only. Nothing here may reference analytics_meta.client or
-- analytics_meta.source (the tenant can't read them, and deploy-migrate drops
-- them around Prisma migrations).
--
-- The one exception is analytics_api.metric: the global metric registry (no
-- client data), an owner-rights security_barrier view so callers never need
-- SELECT on analytics_meta.metric.
--
-- Granted to the reader and the tenant; never the writer (it loads, it doesn't serve reads).

CREATE VIEW analytics_api.metric WITH (security_barrier = true) AS
SELECT metric_id, kind, name, additive, description
  FROM analytics_meta.metric;

-- Detail ----------------------------------------------------------------------

CREATE VIEW analytics_api.gsc_query_page_day WITH (security_invoker = true) AS
SELECT f.client_key, f.source_id, f.day,
       f.query_id, q.query_text, f.page_id, p.page_url,
       f.clicks, f.impressions, f.position_x_impr
  FROM analytics_fact.gsc_query_page_day f
  JOIN analytics_dim.gsc_query q ON q.client_key = f.client_key AND q.query_id = f.query_id
  JOIN analytics_dim.gsc_page  p ON p.client_key = f.client_key AND p.page_id = f.page_id;

CREATE VIEW analytics_api.ga_channel_day WITH (security_invoker = true) AS
SELECT f.client_key, f.source_id, f.day, f.channel_id, d.channel_name,
       f.sessions, f.engaged_sessions, f.key_events,
       f.total_users_distinct, f.new_users_distinct, f.active_users_distinct
  FROM analytics_fact.ga_channel_day f
  JOIN analytics_dim.ga_channel d ON d.client_key = f.client_key AND d.channel_id = f.channel_id;

CREATE VIEW analytics_api.ga_source_medium_day WITH (security_invoker = true) AS
SELECT f.client_key, f.source_id, f.day, f.source_medium_id, d.source_medium,
       f.sessions, f.engaged_sessions, f.key_events, f.total_users_distinct
  FROM analytics_fact.ga_source_medium_day f
  JOIN analytics_dim.ga_source_medium d ON d.client_key = f.client_key AND d.source_medium_id = f.source_medium_id;

CREATE VIEW analytics_api.ga_country_day WITH (security_invoker = true) AS
SELECT f.client_key, f.source_id, f.day, f.country_id, d.country_name,
       f.sessions, f.key_events, f.total_users_distinct
  FROM analytics_fact.ga_country_day f
  JOIN analytics_dim.ga_country d ON d.client_key = f.client_key AND d.country_id = f.country_id;

CREATE VIEW analytics_api.ga_page_title_day WITH (security_invoker = true) AS
SELECT f.client_key, f.source_id, f.day, f.page_title_id, d.page_title,
       f.screen_page_views, f.sessions, f.key_events, f.total_users_distinct
  FROM analytics_fact.ga_page_title_day f
  JOIN analytics_dim.ga_page_title d ON d.client_key = f.client_key AND d.page_title_id = f.page_title_id;

CREATE VIEW analytics_api.ga_event_day WITH (security_invoker = true) AS
SELECT f.client_key, f.source_id, f.day, f.event_id, d.event_name,
       f.event_count, f.key_events, f.total_users_distinct
  FROM analytics_fact.ga_event_day f
  JOIN analytics_dim.ga_event d ON d.client_key = f.client_key AND d.event_id = f.event_id;

CREATE VIEW analytics_api.ads_campaign_day WITH (security_invoker = true) AS
SELECT f.client_key, f.source_id, f.day, f.campaign_id,
       d.external_id AS campaign_external_id, d.campaign_name, d.campaign_type,
       f.cost_micros, f.clicks, f.impressions, f.interactions,
       f.conversions, f.conversions_value, f.phone_calls
  FROM analytics_fact.ads_campaign_day f
  JOIN analytics_dim.ads_campaign d ON d.client_key = f.client_key AND d.campaign_id = f.campaign_id;

CREATE VIEW analytics_api.fb_campaign_day WITH (security_invoker = true) AS
SELECT f.client_key, f.source_id, f.day, f.campaign_id,
       d.external_id AS campaign_external_id, d.campaign_name, d.objective,
       f.cost_micros, f.clicks, f.impressions, f.leads,
       f.conversions, f.conversions_value, f.reach_distinct
  FROM analytics_fact.fb_campaign_day f
  JOIN analytics_dim.fb_campaign d ON d.client_key = f.client_key AND d.campaign_id = f.campaign_id;

CREATE VIEW analytics_api.gbp_metric_day WITH (security_invoker = true) AS
SELECT f.client_key, f.source_id, f.day, f.metric_id, m.name AS metric, f.value
  FROM analytics_fact.gbp_metric_day f
  JOIN analytics_api.metric m ON m.metric_id = f.metric_id;

CREATE VIEW analytics_api.lsa_lead WITH (security_invoker = true) AS
SELECT client_key, source_id, day, lead_id, created_at, lead_type, lead_status,
       category, service, charged,
       consumer_name, consumer_phone, consumer_email, personal_nulled_at
  FROM analytics_fact.lsa_lead;

CREATE VIEW analytics_api.lsa_lead_message WITH (security_invoker = true) AS
SELECT client_key, source_id, day, lead_id, message_id, sent_at, direction,
       body, attachment_urls, personal_nulled_at
  FROM analytics_fact.lsa_lead_message;

CREATE VIEW analytics_api.callrail_call WITH (security_invoker = true) AS
SELECT client_key, source_id, day, call_id, started_at, duration_seconds, answered,
       first_call, direction, lead_source, tracking_number,
       caller_name, caller_phone, recording_url, transcript, personal_nulled_at
  FROM analytics_fact.callrail_call;

CREATE VIEW analytics_api.ghl_call WITH (security_invoker = true) AS
SELECT client_key, source_id, day, call_id, started_at, duration_seconds, answered,
       direction, call_status, contact_name, contact_phone, personal_nulled_at
  FROM analytics_fact.ghl_call;

CREATE VIEW analytics_api.ghl_form WITH (security_invoker = true) AS
SELECT client_key, source_id, day, submission_id, submitted_at, form_name, lead_source,
       contact_name, contact_email, contact_phone, fields, personal_nulled_at
  FROM analytics_fact.ghl_form;

-- Daily totals ----------------------------------------------------------------

CREATE VIEW analytics_api.gsc_day WITH (security_invoker = true) AS
SELECT client_key, source_id, day, clicks, impressions, position_x_impr
  FROM analytics_agg.gsc_day;

CREATE VIEW analytics_api.ga_day WITH (security_invoker = true) AS
SELECT client_key, source_id, day, sessions, engaged_sessions, key_events, screen_page_views,
       total_users_distinct, new_users_distinct, active_users_distinct, sampled, thresholded
  FROM analytics_agg.ga_day;

CREATE VIEW analytics_api.ads_day WITH (security_invoker = true) AS
SELECT client_key, source_id, day, cost_micros, clicks, impressions, interactions,
       conversions, conversions_value, phone_calls
  FROM analytics_agg.ads_day;

CREATE VIEW analytics_api.fb_day WITH (security_invoker = true) AS
SELECT client_key, source_id, day, cost_micros, clicks, impressions, leads,
       conversions, conversions_value, reach_distinct
  FROM analytics_agg.fb_day;

CREATE VIEW analytics_api.lsa_day WITH (security_invoker = true) AS
SELECT client_key, source_id, day, leads, charged_leads, phone_leads, message_leads, cost_micros
  FROM analytics_agg.lsa_day;

CREATE VIEW analytics_api.gbp_day WITH (security_invoker = true) AS
SELECT client_key, source_id, day, impressions_maps, impressions_search, call_clicks,
       website_clicks, direction_requests, conversations, bookings
  FROM analytics_agg.gbp_day;

CREATE VIEW analytics_api.calls_day WITH (security_invoker = true) AS
SELECT client_key, source_id, day, calls, answered_calls, first_time_calls, duration_seconds
  FROM analytics_agg.calls_day;

CREATE VIEW analytics_api.forms_day WITH (security_invoker = true) AS
SELECT client_key, source_id, day, submissions
  FROM analytics_agg.forms_day;

-- Monthly totals --------------------------------------------------------------

CREATE VIEW analytics_api.source_month WITH (security_invoker = true) AS
SELECT s.client_key, s.source_id, s.month, s.metric_id, m.kind, m.name AS metric, m.additive, s.value
  FROM analytics_agg.source_month s
  JOIN analytics_api.metric m ON m.metric_id = s.metric_id;

-- What reports, the health score and portfolio views read: the client's active
-- sources summed per month and metric. A non-additive metric (distinct count)
-- is never summed across sources: value is null when more than one source
-- reports it; source_count says how many did.
CREATE VIEW analytics_api.client_month WITH (security_invoker = true) AS
SELECT s.client_key, s.month, m.kind, m.name AS metric, m.additive,
       CASE WHEN m.additive OR count(*) = 1 THEN sum(s.value) END AS value,
       count(*)::int AS source_count
  FROM analytics_agg.source_month s
  JOIN analytics_api.metric m ON m.metric_id = s.metric_id
 WHERE s.source_id <> ALL ((SELECT analytics_meta.inactive_source_keys())::int[])
 GROUP BY s.client_key, s.month, m.kind, m.name, m.additive;

REVOKE ALL ON ALL TABLES IN SCHEMA analytics_api FROM PUBLIC;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics_api TO analytics_reader, analytics_tenant;
