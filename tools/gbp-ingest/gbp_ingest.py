#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["requests>=2.32", "psycopg[binary]>=3.2.13"]
# ///
"""Pull Google Business Profile Performance API data into the magnet Postgres.

Single self-contained file. Read-only towards Google, never talks to MagnetOS,
and one failing location never stops the others. Loads daily metrics and
monthly search keywords for every active client with `clients.gbp_location_ids`
(comma separated; bare ids, `locations/ID` or `accounts/A/locations/ID` work).

Requirements: Python 3.10+, `requests`, and a Postgres driver: psycopg2 (already
used by the other seo_automation loaders) or psycopg 3 (`pip install
"psycopg[binary]"`). Or just `uv run gbp_ingest.py`, which reads the inline
metadata above.

Credentials: read from JSON files next to this script, the same ones the other
seo_automation loaders use:
  credentials.json      host, port, dbname, user, password (magnet Postgres:
                        INSERT/UPDATE on the gbp_* tables, CREATE TABLE on
                        first run, SELECT on clients)
  token_info_gmb.json   Google authorized-user token with the business.manage
                        scope (client_id, client_secret, refresh_token)
Without those files it falls back to environment variables: MAGNET_DATABASE_URL,
GOOGLE_GBP_CLIENT_ID, GOOGLE_GBP_CLIENT_SECRET, GOOGLE_GBP_REFRESH_TOKEN.

White-label agencies: each agency's Google login goes in its own
token_info_gmb_<agency id>.json next to the others (the MagnetOS agency id, as
shown on the agency's page), in the same format as token_info_gmb.json.
MagnetOS writes that agency id into `clients.gbp_login` for the agency's
clients. A location is read only with its client's login: ours when
gbp_login is empty, else that agency's file. With no file for the agency, its
locations fail and are recorded; they are never read with our login.

Setup: the three gbp_* tables are created automatically on startup. Two
statements need elevated rights and are NOT run for you; if one is missing the
loader exits and prints it:
  ALTER TABLE clients ADD COLUMN IF NOT EXISTS gbp_location_ids text;
  ALTER TABLE clients ADD COLUMN IF NOT EXISTS gbp_login text;

First run (60 days of daily metrics plus the last 2 keyword months; a location
seen for the first time gets the same history automatically):
  python gbp_ingest.py --backfill

Nightly cron (19:00 UTC = 3 AM PHT; re-fetches the last 10 days and the last
2 complete months of keywords):
  0 19 * * * cd /path && /path/.venv/bin/python gbp_ingest.py >> gbp-ingest.log 2>&1

Flags: --backfill (full history for all locations), --location ID (only that
location), --dry-run (fetch and count, write nothing).

Exit codes: 0 = done (per-location errors are stored in
gbp_ingest_state.last_error); 1 = setup failed (env, DB, schema, token) or
every location failed. Each run prints
`gbp-ingest: ok=N failed=N rows=N elapsed=Ns`.

Running tests (repo only): `pip install pytest`, then in this folder
`python -m pytest -q` (tests/ and conftest.py; no database or network needed).
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys
import time
from dataclasses import dataclass
from datetime import date, timedelta

import requests

SCHEMA_SQL = """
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
  backfilled_at    timestamptz,        -- null = needs the first-run backfill
  last_success_at  timestamptz,
  last_error       text,
  last_error_at    timestamptz
);
"""

# gbp_login: empty = our Google login, else the MagnetOS agency id whose
# token_info_gmb_<agency id>.json reads this client's locations.
CLIENTS_COLUMNS = {
    "gbp_location_ids": "ALTER TABLE clients ADD COLUMN IF NOT EXISTS gbp_location_ids text;",
    "gbp_login": "ALTER TABLE clients ADD COLUMN IF NOT EXISTS gbp_login text;",
}

# --- parsing helpers (pure) ---

METRIC_COLUMNS: dict[str, str] = {
    "BUSINESS_IMPRESSIONS_DESKTOP_MAPS": "impressions_desktop_maps",
    "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH": "impressions_desktop_search",
    "BUSINESS_IMPRESSIONS_MOBILE_MAPS": "impressions_mobile_maps",
    "BUSINESS_IMPRESSIONS_MOBILE_SEARCH": "impressions_mobile_search",
    "CALL_CLICKS": "call_clicks",
    "WEBSITE_CLICKS": "website_clicks",
    "BUSINESS_DIRECTION_REQUESTS": "direction_requests",
    "BUSINESS_CONVERSATIONS": "conversations",
    "BUSINESS_BOOKINGS": "bookings",
}

DAILY_REFETCH_DAYS = 10
BACKFILL_DAYS = 60
KEYWORD_MONTHS = 2
KEYWORD_MONTHS_BACKFILL = 2


def normalize_location_id(token: str) -> str | None:
    """Bare numeric id from '123', 'locations/123' or 'accounts/9/locations/123'."""
    token = (token or "").strip()
    if not token:
        return None
    marker = "locations/"
    if marker in token:
        token = token.rsplit(marker, 1)[1]
    token = token.strip().strip("/")
    return token or None


def location_ids_from_clients(rows: list[tuple]) -> list[str]:
    return sorted(location_logins(rows))


def location_logins(rows: list[tuple]) -> dict[str, str | None]:
    """{location id: the Google login that reads it}. Rows are (client id,
    gbp_location_ids[, gbp_login]); no login means ours. An id listed by both a
    house client and an agency's client belongs to the agency."""
    logins: dict[str, str | None] = {}
    for row in rows:
        raw = row[1]
        login = (row[2] if len(row) > 2 else None) or None
        for part in (raw or "").split(","):
            loc = normalize_location_id(part)
            if loc and (loc not in logins or login):
                logins[loc] = login if login else logins.get(loc)
    return logins


def _to_int(value) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def parse_daily(resp: dict) -> dict[date, dict[str, int | None]]:
    """fetchMultiDailyMetricsTimeSeries response -> {date: {column: value}}.

    A dated entry without a value means 0, except trailing days: Google returns
    value-less entries for days it hasn't processed yet, so every date after the
    latest explicit value (across all series) is dropped. Unknown metrics are ignored.
    """
    out: dict[date, dict[str, int | None]] = {}
    latest_valued: date | None = None
    for multi in (resp or {}).get("multiDailyMetricTimeSeries", []) or []:
        for series in multi.get("dailyMetricTimeSeries", []) or []:
            column = METRIC_COLUMNS.get(series.get("dailyMetric"))
            if column is None:
                continue
            for dv in (series.get("timeSeries") or {}).get("datedValues", []) or []:
                d = dv.get("date") or {}
                try:
                    day = date(int(d["year"]), int(d["month"]), int(d["day"]))
                except (KeyError, TypeError, ValueError):
                    continue
                value = _to_int(dv.get("value"))
                if value is not None and (latest_valued is None or day > latest_valued):
                    latest_valued = day
                out.setdefault(day, {})[column] = 0 if value is None else value
    if latest_valued is None:
        return {}
    return {day: cols for day, cols in out.items() if day <= latest_valued}


def parse_keywords(resp: dict) -> list[tuple[str, int | None, int | None]]:
    """searchkeywords response -> [(keyword, impressions, threshold)]."""
    rows: list[tuple[str, int | None, int | None]] = []
    for item in (resp or {}).get("searchKeywordsCounts", []) or []:
        keyword = item.get("searchKeyword")
        if not keyword:
            continue
        iv = item.get("insightsValue") or {}
        rows.append((keyword, _to_int(iv.get("value")), _to_int(iv.get("threshold"))))
    return rows


def daily_range(today: date, backfill: bool) -> tuple[date, date]:
    days = BACKFILL_DAYS if backfill else DAILY_REFETCH_DAYS
    return today - timedelta(days=days), today


def keyword_months(today: date, backfill: bool) -> list[date]:
    """First-of-month dates for complete months only, oldest first."""
    count = KEYWORD_MONTHS_BACKFILL if backfill else KEYWORD_MONTHS
    year, month = today.year, today.month
    months: list[date] = []
    for _ in range(count):
        month -= 1
        if month == 0:
            year, month = year - 1, 12
        months.append(date(year, month, 1))
    return months[::-1]


# --- Google API + Postgres + runner ---

TOKEN_URL = "https://oauth2.googleapis.com/token"
PERF_BASE = "https://businessprofileperformance.googleapis.com/v1"
MAX_TRIES = 5
TIMEOUT_S = 60


class LocationError(Exception):
    """Google refused this location (403/404). Not retried."""


class ApiError(Exception):
    """Failure that is not a location refusal (retries exhausted, or other 4xx)."""


class TokenError(ApiError):
    """Token refresh failed. Mid-run it counts as that location's error."""


class GbpApi:
    def __init__(self, client_id, client_secret, refresh_token, session=None, sleep=time.sleep):
        self._client_id = client_id
        self._client_secret = client_secret
        self._refresh_token = refresh_token
        self._session = session or requests.Session()
        self._sleep = sleep
        self._token = None
        self._token_expires_at = 0.0

    def access_token(self) -> str:
        if self._token and time.time() < self._token_expires_at - 60:
            return self._token
        last = ""
        for attempt in range(MAX_TRIES):
            if attempt:
                self._sleep(2 ** attempt)
            try:
                resp = self._session.post(
                    TOKEN_URL,
                    data={
                        "client_id": self._client_id,
                        "client_secret": self._client_secret,
                        "refresh_token": self._refresh_token,
                        "grant_type": "refresh_token",
                    },
                    timeout=TIMEOUT_S,
                )
            except requests.RequestException as exc:
                last = f"network error: {exc}"
                continue
            if resp.status_code == 200:
                break
            last = f"{resp.status_code} {resp.text[:200]}"
            if resp.status_code != 429 and resp.status_code < 500:
                raise TokenError(f"token refresh failed: {last}")
        else:
            raise TokenError(f"token refresh gave up after {MAX_TRIES} tries: {last}")
        body = resp.json()
        self._token = body["access_token"]
        self._token_expires_at = time.time() + int(body.get("expires_in", 3600))
        return self._token

    def _get(self, url: str, params) -> dict:
        last = ""
        for attempt in range(MAX_TRIES):
            if attempt:
                self._sleep(2 ** attempt)
            try:
                resp = self._session.get(
                    url,
                    params=params,
                    headers={"Authorization": f"Bearer {self.access_token()}"},
                    timeout=TIMEOUT_S,
                )
            except requests.RequestException as exc:
                last = f"network error: {exc}"
                continue
            status = resp.status_code
            if status in (403, 404):
                raise LocationError(f"{status} {resp.text[:200]}")
            if status == 429 or status >= 500:
                last = f"{status} {resp.text[:200]}"
                continue
            if status != 200:
                raise ApiError(f"{status} {resp.text[:200]}")
            return resp.json()
        raise ApiError(f"gave up after {MAX_TRIES} tries: {last}")

    def fetch_daily(self, location_id: str, start: date, end: date) -> dict:
        params = [("dailyMetrics", m) for m in METRIC_COLUMNS]
        for prefix, d in (("dailyRange.start_date", start), ("dailyRange.end_date", end)):
            params += [
                (f"{prefix}.year", d.year),
                (f"{prefix}.month", d.month),
                (f"{prefix}.day", d.day),
            ]
        return self._get(
            f"{PERF_BASE}/locations/{location_id}:fetchMultiDailyMetricsTimeSeries", params
        )

    def fetch_keywords(self, location_id: str, month: date) -> list:
        # One month per request: Google aggregates a multi-month range.
        base = [
            ("monthlyRange.start_month.year", month.year),
            ("monthlyRange.start_month.month", month.month),
            ("monthlyRange.end_month.year", month.year),
            ("monthlyRange.end_month.month", month.month),
        ]
        items: list = []
        token = None
        while True:
            params = base + ([("pageToken", token)] if token else [])
            body = self._get(
                f"{PERF_BASE}/locations/{location_id}/searchkeywords/impressions/monthly", params
            )
            items += body.get("searchKeywordsCounts", []) or []
            token = body.get("nextPageToken")
            if not token:
                return items


class LoginRouter:
    """Our Google login plus one per white-label agency. A location is read only
    with the login of the client it belongs to (`clients.gbp_login`): ours when
    that is empty, else the agency's token file. Never a fallback to ours, since
    an agency's client must not be read with our account."""

    def __init__(self, ours, agencies: dict):
        self._ours = ours
        self._agencies = dict(agencies)

    def for_login(self, login: str | None):
        if not login:
            return self._ours
        api = self._agencies.get(login)
        if api is None:
            raise TokenError(f"no token_info_gmb_{login}.json for this location's agency")
        return api


class MagnetStore:
    """Postgres access. A location's upserts share one transaction, committed
    by mark_success (or rolled back by mark_error)."""

    TABLES = ("gbp_daily_metrics", "gbp_search_keywords", "gbp_ingest_state")

    def __init__(self, dsn):
        """`dsn` is a Postgres URL or a dict of connect kwargs. Uses psycopg 3
        when installed, else psycopg2 (what the other seo_automation loaders use)."""
        try:  # lazy: tests run without either
            import psycopg as driver
            self._batch = None
        except ImportError:
            import psycopg2 as driver
            from psycopg2.extras import execute_batch
            self._batch = execute_batch

        self._conn = driver.connect(**dsn) if isinstance(dsn, dict) else driver.connect(dsn)

    def _executemany(self, sql: str, data: list) -> None:
        with self._conn.cursor() as cur:
            if self._batch:  # psycopg2's executemany is one round trip per row
                self._batch(cur, sql, data, page_size=500)
            else:
                cur.executemany(sql, data)

    def active_client_location_rows(self) -> list:
        with self._conn.cursor() as cur:
            cur.execute(
                "SELECT id, gbp_location_ids, gbp_login FROM clients "
                "WHERE client_status IS DISTINCT FROM false "
                "AND gbp_location_ids IS NOT NULL AND btrim(gbp_location_ids) <> ''"
            )
            rows = cur.fetchall()
        self._conn.commit()
        return [(r[0], r[1], r[2]) for r in rows]

    def ensure_schema(self) -> None:
        # Idempotent; needs CREATE TABLE only.
        with self._conn.cursor() as cur:
            cur.execute(SCHEMA_SQL)
        self._conn.commit()
        with self._conn.cursor() as cur:
            cur.execute(
                "SELECT table_name FROM information_schema.tables "
                "WHERE table_schema = current_schema() AND table_name = ANY(%s)",
                (list(self.TABLES),),
            )
            found = {r[0] for r in cur.fetchall()}
            missing = []
            for column, sql in CLIENTS_COLUMNS.items():
                cur.execute(
                    "SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() "
                    f"AND table_name = 'clients' AND column_name = '{column}'"
                )
                if cur.fetchone() is None:
                    missing.append(sql)
        self._conn.commit()
        if found != set(self.TABLES):
            raise SystemExit("gbp_* tables are missing and could not be created")
        if missing:
            raise SystemExit(
                "clients columns are missing. Run this once with an elevated role, then retry: "
                + " ".join(missing)
            )

    def state(self, location_id: str):
        with self._conn.cursor() as cur:
            cur.execute(
                "SELECT backfilled_at, last_success_at FROM gbp_ingest_state WHERE location_id = %s",
                (location_id,),
            )
            row = cur.fetchone()
        self._conn.commit()
        return None if row is None else {"backfilled_at": row[0], "last_success_at": row[1]}

    def upsert_daily(self, location_id: str, parsed: dict) -> None:
        columns = list(METRIC_COLUMNS.values())
        sql = (
            f"INSERT INTO gbp_daily_metrics (location_id, date, {', '.join(columns)}) "
            f"VALUES (%s, %s, {', '.join(['%s'] * len(columns))}) "
            "ON CONFLICT (location_id, date) DO UPDATE SET "
            + ", ".join(f"{c} = EXCLUDED.{c}" for c in columns)
            + ", updated_at = now()"
        )
        data = [(location_id, day, *(vals.get(c) for c in columns)) for day, vals in parsed.items()]
        if data:
            self._executemany(sql, data)

    def upsert_keywords(self, location_id: str, month: date, rows: list) -> None:
        sql = (
            "INSERT INTO gbp_search_keywords (location_id, month, keyword, impressions, threshold) "
            "VALUES (%s, %s, %s, %s, %s) "
            "ON CONFLICT (location_id, month, keyword) DO UPDATE SET "
            "impressions = EXCLUDED.impressions, threshold = EXCLUDED.threshold, updated_at = now()"
        )
        # Dedupe by keyword so a batch never repeats a key.
        data = list({kw: (location_id, month, kw, imp, thr) for kw, imp, thr in rows}.values())
        if data:
            self._executemany(sql, data)

    def mark_success(self, location_id: str, backfilled: bool) -> None:
        with self._conn.cursor() as cur:
            cur.execute(
                "INSERT INTO gbp_ingest_state (location_id, backfilled_at, last_success_at) "
                "VALUES (%s, CASE WHEN %s THEN now() END, now()) "
                "ON CONFLICT (location_id) DO UPDATE SET "
                "backfilled_at = CASE WHEN %s THEN now() ELSE gbp_ingest_state.backfilled_at END, "
                "last_success_at = now(), last_error = NULL, last_error_at = NULL",
                (location_id, backfilled, backfilled),
            )
        self._conn.commit()

    def mark_error(self, location_id: str, msg: str) -> None:
        self._conn.rollback()
        with self._conn.cursor() as cur:
            cur.execute(
                "INSERT INTO gbp_ingest_state (location_id, last_error, last_error_at) "
                "VALUES (%s, %s, now()) "
                "ON CONFLICT (location_id) DO UPDATE SET last_error = EXCLUDED.last_error, "
                "last_error_at = now()",
                (location_id, msg[:1000]),
            )
        self._conn.commit()

    def close(self) -> None:
        self._conn.close()


@dataclass
class RunSummary:
    ok: int
    failed: int
    rows: int
    elapsed_s: float


def _ingest_location(api, store, location_id, today, backfill, dry_run) -> int:
    start, end = daily_range(today, backfill)
    parsed = parse_daily(api.fetch_daily(location_id, start, end))
    rows = len(parsed)
    if not dry_run:
        store.upsert_daily(location_id, parsed)
    for month in keyword_months(today, backfill):
        kw = parse_keywords({"searchKeywordsCounts": api.fetch_keywords(location_id, month)})
        rows += len(kw)
        if not dry_run:
            store.upsert_keywords(location_id, month, kw)
    if not dry_run:
        store.mark_success(location_id, backfilled=backfill)
    return rows


def run(api, store, today: date, *, force_backfill=False, only_location=None,
        dry_run=False) -> RunSummary:
    started = time.monotonic()
    logins = location_logins(store.active_client_location_rows())
    ids = sorted(logins)
    if only_location:
        ids = [i for i in ids if i == only_location]
    ok = failed = rows = 0
    for location_id in ids:
        try:
            # A LoginRouter picks the location's own login; a plain GbpApi is ours.
            loc_api = api.for_login(logins[location_id]) if hasattr(api, "for_login") else api
            state = store.state(location_id)
            backfill = force_backfill or state is None or not state.get("backfilled_at")
            rows += _ingest_location(loc_api, store, location_id, today, backfill, dry_run)
            ok += 1
        except Exception as exc:  # one location must never stop the others
            failed += 1
            msg = f"{type(exc).__name__}: {exc}"
            print(f"gbp-ingest: location {location_id} failed: {msg}", file=sys.stderr)
            if not dry_run:
                try:
                    store.mark_error(location_id, msg)
                except Exception as exc2:
                    print(f"gbp-ingest: could not record error for {location_id}: {exc2}",
                          file=sys.stderr)
    return RunSummary(ok, failed, rows, time.monotonic() - started)


DB_KEYS = ("host", "port", "dbname", "user", "password")
GOOGLE_KEYS = ("client_id", "client_secret", "refresh_token")
ENV_DB = "MAGNET_DATABASE_URL"
ENV_GOOGLE = ("GOOGLE_GBP_CLIENT_ID", "GOOGLE_GBP_CLIENT_SECRET", "GOOGLE_GBP_REFRESH_TOKEN")


def _read_json(path: str) -> dict | None:
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def load_credentials(base_dir: str) -> tuple:
    """(db connect info, our token, {agency id: token}), each token being
    (client_id, client_secret, refresh_token).

    Agencies' tokens come from token_info_gmb_<agency id>.json. Prefers
    credentials.json / token_info_gmb.json in `base_dir`, falling back to
    environment variables. Raises SystemExit naming whatever is missing."""
    config = _read_json(os.path.join(base_dir, "credentials.json"))
    if config is not None:
        missing = [k for k in DB_KEYS if not config.get(k)]
        if missing:
            raise SystemExit(f"credentials.json is missing: {', '.join(missing)}")
        dsn = {k: config[k] for k in DB_KEYS}
    elif os.environ.get(ENV_DB):
        dsn = os.environ[ENV_DB]
    else:
        raise SystemExit(f"no credentials.json next to the script and {ENV_DB} is not set")

    token = _read_json(os.path.join(base_dir, "token_info_gmb.json"))
    if token is not None:
        missing = [k for k in GOOGLE_KEYS if not token.get(k)]
        if missing:
            raise SystemExit(f"token_info_gmb.json is missing: {', '.join(missing)}")
        google = tuple(token[k] for k in GOOGLE_KEYS)
    else:
        missing = [n for n in ENV_GOOGLE if not os.environ.get(n)]
        if missing:
            raise SystemExit("no token_info_gmb.json next to the script and env is missing: "
                             + ", ".join(missing))
        google = tuple(os.environ[n] for n in ENV_GOOGLE)

    agencies = {}
    for path in sorted(glob.glob(os.path.join(glob.escape(base_dir), "token_info_gmb_*.json"))):
        # A bad agency file must not stop everyone else's data.
        try:
            agency_token = _read_json(path) or {}
        except ValueError as exc:
            print(f"gbp-ingest: skipping {os.path.basename(path)}: {exc}", file=sys.stderr)
            continue
        missing = [k for k in GOOGLE_KEYS if not agency_token.get(k)]
        if missing:
            print(f"gbp-ingest: skipping {os.path.basename(path)}, missing: {', '.join(missing)}",
                  file=sys.stderr)
            continue
        agency_id = os.path.basename(path)[len("token_info_gmb_"):-len(".json")]
        agencies[agency_id] = tuple(agency_token[k] for k in GOOGLE_KEYS)
    return dsn, google, agencies


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Load GBP performance data into the magnet DB.")
    parser.add_argument("--backfill", action="store_true", help="force full history for all locations")
    parser.add_argument("--location", help="only this location id (debugging)")
    parser.add_argument("--dry-run", action="store_true", help="fetch and count, write nothing")
    args = parser.parse_args(argv)

    try:
        dsn, ours_token, agency_tokens = load_credentials(os.path.dirname(os.path.abspath(__file__)))
        store = MagnetStore(dsn)
        store.ensure_schema()
        ours = GbpApi(*ours_token)
        api = LoginRouter(ours, {a: GbpApi(*t) for a, t in agency_tokens.items()})
        try:
            ours.access_token()
        except Exception as exc:
            # Our login failing shouldn't stop the agencies' clients. Each of our
            # locations then fails on its own and is recorded.
            if not agency_tokens:
                raise
            print(f"gbp-ingest: our Google login failed, agencies' clients still run: {exc}",
                  file=sys.stderr)
    except SystemExit as exc:
        print(f"gbp-ingest: setup failed: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        print(f"gbp-ingest: setup failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1

    only = normalize_location_id(args.location) if args.location else None
    try:
        summary = run(api, store, date.today(), force_backfill=args.backfill,
                      only_location=only, dry_run=args.dry_run)
    finally:
        store.close()
    print(f"gbp-ingest: ok={summary.ok} failed={summary.failed} rows={summary.rows} "
          f"elapsed={summary.elapsed_s:.0f}s")
    return 1 if summary.ok == 0 and summary.failed > 0 else 0


if __name__ == "__main__":
    sys.exit(main())
