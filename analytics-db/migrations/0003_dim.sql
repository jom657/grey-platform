-- 0003: per-client dictionaries (analytics store design §4.4).
--
-- Long texts (queries, page URLs, page titles, source/medium, events, channels,
-- countries) are stored once per client and referenced by bigint id from the
-- fact tables. text_hash = first 16 bytes of sha256(text); the loader inserts
-- only texts missing from the dictionary (anti-join first, so conflicts burn no
-- identity values). Keys lead with client_key (co-location readiness, §3).
-- Grants, RLS and policies come from 0006 (analytics_meta.secure_table).

CREATE TABLE analytics_dim.gsc_query (
  client_key  int    NOT NULL,
  query_id    bigint GENERATED ALWAYS AS IDENTITY,
  query_text  text   NOT NULL,
  text_hash   bytea  NOT NULL CHECK (octet_length(text_hash) = 16),
  last_seen   date   NOT NULL,
  PRIMARY KEY (client_key, query_id),
  UNIQUE (client_key, text_hash)
);

CREATE TABLE analytics_dim.gsc_page (
  client_key  int    NOT NULL,
  page_id     bigint GENERATED ALWAYS AS IDENTITY,
  page_url    text   NOT NULL,
  text_hash   bytea  NOT NULL CHECK (octet_length(text_hash) = 16),
  last_seen   date   NOT NULL,
  PRIMARY KEY (client_key, page_id),
  UNIQUE (client_key, text_hash)
);

CREATE TABLE analytics_dim.ga_channel (
  client_key    int    NOT NULL,
  channel_id    bigint GENERATED ALWAYS AS IDENTITY,
  channel_name  text   NOT NULL,
  text_hash     bytea  NOT NULL CHECK (octet_length(text_hash) = 16),
  last_seen     date   NOT NULL,
  PRIMARY KEY (client_key, channel_id),
  UNIQUE (client_key, text_hash)
);

CREATE TABLE analytics_dim.ga_source_medium (
  client_key        int    NOT NULL,
  source_medium_id  bigint GENERATED ALWAYS AS IDENTITY,
  source_medium     text   NOT NULL,
  text_hash         bytea  NOT NULL CHECK (octet_length(text_hash) = 16),
  last_seen         date   NOT NULL,
  PRIMARY KEY (client_key, source_medium_id),
  UNIQUE (client_key, text_hash)
);

CREATE TABLE analytics_dim.ga_country (
  client_key    int    NOT NULL,
  country_id    bigint GENERATED ALWAYS AS IDENTITY,
  country_name  text   NOT NULL,
  text_hash     bytea  NOT NULL CHECK (octet_length(text_hash) = 16),
  last_seen     date   NOT NULL,
  PRIMARY KEY (client_key, country_id),
  UNIQUE (client_key, text_hash)
);

CREATE TABLE analytics_dim.ga_page_title (
  client_key     int    NOT NULL,
  page_title_id  bigint GENERATED ALWAYS AS IDENTITY,
  page_title     text   NOT NULL,
  text_hash      bytea  NOT NULL CHECK (octet_length(text_hash) = 16),
  last_seen      date   NOT NULL,
  PRIMARY KEY (client_key, page_title_id),
  UNIQUE (client_key, text_hash)
);

CREATE TABLE analytics_dim.ga_event (
  client_key  int    NOT NULL,
  event_id    bigint GENERATED ALWAYS AS IDENTITY,
  event_name  text   NOT NULL,
  text_hash   bytea  NOT NULL CHECK (octet_length(text_hash) = 16),
  last_seen   date   NOT NULL,
  PRIMARY KEY (client_key, event_id),
  UNIQUE (client_key, text_hash)
);

-- Campaigns are keyed by the platform's own campaign id within one ad account
-- (source); the name is the latest seen.
CREATE TABLE analytics_dim.ads_campaign (
  client_key     int    NOT NULL,
  source_id      int    NOT NULL,
  campaign_id    bigint GENERATED ALWAYS AS IDENTITY,
  external_id    text   NOT NULL,
  campaign_name  text   NOT NULL,
  campaign_type  text,
  last_seen      date   NOT NULL,
  PRIMARY KEY (client_key, campaign_id),
  UNIQUE (client_key, source_id, external_id)
);

CREATE TABLE analytics_dim.fb_campaign (
  client_key     int    NOT NULL,
  source_id      int    NOT NULL,
  campaign_id    bigint GENERATED ALWAYS AS IDENTITY,
  external_id    text   NOT NULL,
  campaign_name  text   NOT NULL,
  objective      text,
  last_seen      date   NOT NULL,
  PRIMARY KEY (client_key, campaign_id),
  UNIQUE (client_key, source_id, external_id)
);
