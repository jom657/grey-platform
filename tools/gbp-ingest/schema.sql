ALTER TABLE clients ADD COLUMN IF NOT EXISTS gbp_location_ids text;

CREATE TABLE IF NOT EXISTS gbp_daily_metrics (
  location_id                    text NOT NULL,   -- bare numeric id
  date                           date NOT NULL,
  impressions_desktop_maps       int,
  impressions_desktop_search     int,
  impressions_mobile_maps        int,
  impressions_mobile_search      int,
  call_clicks                    int,
  website_clicks                 int,
  direction_requests             int,
  conversations                  int,
  bookings                       int,
  updated_at                     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, date)
);

CREATE TABLE IF NOT EXISTS gbp_search_keywords (
  location_id  text NOT NULL,
  month        date NOT NULL,          -- first day of the month
  keyword      text NOT NULL,
  impressions  int,                    -- exact value when Google gives one
  threshold    int,                    -- "fewer than N" when Google hides the exact count
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, month, keyword)
);

CREATE TABLE IF NOT EXISTS gbp_ingest_state (
  location_id      text PRIMARY KEY,
  backfilled_at    timestamptz,        -- null = needs the ~18-month backfill
  last_success_at  timestamptz,
  last_error       text,
  last_error_at    timestamptz
);
