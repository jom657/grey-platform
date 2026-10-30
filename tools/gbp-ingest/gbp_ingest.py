"""Pull Google Business Profile Performance API data into the magnet Postgres.

Read-only towards Google. One failing location never stops the others.
See README.md for setup and the cron line.
"""
from __future__ import annotations

import argparse
import os
import sys
import time
from dataclasses import dataclass
from datetime import date

import requests

from gbp_core import (
    METRIC_COLUMNS,
    daily_range,
    keyword_months,
    location_ids_from_clients,
    normalize_location_id,
    parse_daily,
    parse_keywords,
)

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


class MagnetStore:
    """Postgres access. A location's upserts share one transaction, committed
    by mark_success (or rolled back by mark_error)."""

    TABLES = ("gbp_daily_metrics", "gbp_search_keywords", "gbp_ingest_state")

    def __init__(self, dsn: str):
        import psycopg  # lazy: tests run without it

        self._conn = psycopg.connect(dsn)

    def active_client_location_rows(self) -> list:
        with self._conn.cursor() as cur:
            cur.execute(
                "SELECT id, gbp_location_ids FROM clients "
                "WHERE client_status IS DISTINCT FROM false "
                "AND gbp_location_ids IS NOT NULL AND btrim(gbp_location_ids) <> ''"
            )
            rows = cur.fetchall()
        self._conn.commit()
        return [(r[0], r[1]) for r in rows]

    def ensure_schema(self) -> None:
        with self._conn.cursor() as cur:
            cur.execute(
                "SELECT table_name FROM information_schema.tables "
                "WHERE table_schema = current_schema() AND table_name = ANY(%s)",
                (list(self.TABLES),),
            )
            found = {r[0] for r in cur.fetchall()}
            cur.execute(
                "SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() "
                "AND table_name = 'clients' AND column_name = 'gbp_location_ids'"
            )
            has_column = cur.fetchone() is not None
        self._conn.commit()
        if found != set(self.TABLES) or not has_column:
            raise SystemExit("run schema.sql first")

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
            with self._conn.cursor() as cur:
                cur.executemany(sql, data)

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
            with self._conn.cursor() as cur:
                cur.executemany(sql, data)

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
    ids = location_ids_from_clients(store.active_client_location_rows())
    if only_location:
        ids = [i for i in ids if i == only_location]
    ok = failed = rows = 0
    for location_id in ids:
        try:
            state = store.state(location_id)
            backfill = force_backfill or state is None or not state.get("backfilled_at")
            rows += _ingest_location(api, store, location_id, today, backfill, dry_run)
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


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Load GBP performance data into the magnet DB.")
    parser.add_argument("--backfill", action="store_true", help="force full history for all locations")
    parser.add_argument("--location", help="only this location id (debugging)")
    parser.add_argument("--dry-run", action="store_true", help="fetch and count, write nothing")
    args = parser.parse_args(argv)

    names = ["MAGNET_DATABASE_URL", "GOOGLE_GBP_CLIENT_ID", "GOOGLE_GBP_CLIENT_SECRET",
             "GOOGLE_GBP_REFRESH_TOKEN"]
    missing = [n for n in names if not os.environ.get(n)]
    if missing:
        print(f"gbp-ingest: missing env: {', '.join(missing)}", file=sys.stderr)
        return 1

    try:
        store = MagnetStore(os.environ["MAGNET_DATABASE_URL"])
        store.ensure_schema()
        api = GbpApi(os.environ["GOOGLE_GBP_CLIENT_ID"], os.environ["GOOGLE_GBP_CLIENT_SECRET"],
                     os.environ["GOOGLE_GBP_REFRESH_TOKEN"])
        api.access_token()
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
