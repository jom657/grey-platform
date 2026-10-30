"""Pure parsing helpers for the GBP Performance API loader. Standard library only."""
from __future__ import annotations

from datetime import date, timedelta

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
BACKFILL_DAYS = 548
KEYWORD_MONTHS = 2
KEYWORD_MONTHS_BACKFILL = 18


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


def location_ids_from_clients(rows: list[tuple[int, str | None]]) -> list[str]:
    ids: set[str] = set()
    for _client_id, raw in rows:
        for part in (raw or "").split(","):
            loc = normalize_location_id(part)
            if loc:
                ids.add(loc)
    return sorted(ids)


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
