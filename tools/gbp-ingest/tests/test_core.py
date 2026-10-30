from datetime import date

from gbp_ingest import (
    daily_range,
    keyword_months,
    location_ids_from_clients,
    normalize_location_id,
    parse_daily,
    parse_keywords,
)


def test_normalize_forms():
    assert normalize_location_id("accounts/9/locations/123") == "123"
    assert normalize_location_id("locations/123") == "123"
    assert normalize_location_id(" 123 ") == "123"
    assert normalize_location_id("  ") is None


def test_ids_dedupe_across_clients():
    rows = [(1, "123, locations/456"), (2, "accounts/1/locations/123"), (3, None)]
    assert location_ids_from_clients(rows) == ["123", "456"]


DAILY = {
    "multiDailyMetricTimeSeries": [
        {
            "dailyMetricTimeSeries": [
                {
                    "dailyMetric": "CALL_CLICKS",
                    "timeSeries": {
                        "datedValues": [
                            {"date": {"year": 2026, "month": 10, "day": 1}, "value": "5"},
                            {"date": {"year": 2026, "month": 10, "day": 2}},
                        ]
                    },
                },
                {
                    "dailyMetric": "WEBSITE_CLICKS",
                    "timeSeries": {
                        "datedValues": [
                            {"date": {"year": 2026, "month": 10, "day": 1}, "value": "3"}
                        ]
                    },
                },
            ]
        }
    ]
}


def test_parse_daily_values_strings_and_missing():
    out = parse_daily(DAILY)
    assert out[date(2026, 10, 1)] == {"call_clicks": 5, "website_clicks": 3}
    # Oct 2 has no value and nothing after Oct 1 does either: trailing, not stored.
    assert date(2026, 10, 2) not in out


def test_parse_daily_ignores_unknown_metric():
    resp = {
        "multiDailyMetricTimeSeries": [
            {
                "dailyMetricTimeSeries": [
                    {
                        "dailyMetric": "BUSINESS_FOOD_ORDERS",
                        "timeSeries": {
                            "datedValues": [
                                {"date": {"year": 2026, "month": 10, "day": 1}, "value": "9"}
                            ]
                        },
                    }
                ]
            }
        ]
    }
    assert parse_daily(resp) == {}


def _series(metric, points):
    return {
        "dailyMetric": metric,
        "timeSeries": {
            "datedValues": [
                {"date": {"year": 2026, "month": 10, "day": d}, **({"value": v} if v is not None else {})}
                for d, v in points
            ]
        },
    }


def test_parse_daily_trims_trailing_unprocessed_days():
    resp = {"multiDailyMetricTimeSeries": [{"dailyMetricTimeSeries": [
        _series("WEBSITE_CLICKS", [(25, "1"), (26, "1"), (27, None), (28, None), (29, None), (30, None)]),
        _series("BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
                [(21, "13"), (26, "10"), (27, None), (28, None), (29, None), (30, None)]),
    ]}]}
    out = parse_daily(resp)
    assert max(out) == date(2026, 10, 26)
    assert date(2026, 10, 27) not in out


def test_parse_daily_keeps_mid_series_empty_day_as_zero():
    resp = {"multiDailyMetricTimeSeries": [{"dailyMetricTimeSeries": [
        _series("CALL_CLICKS", [(1, "2"), (2, None), (3, "4"), (4, None)]),
    ]}]}
    out = parse_daily(resp)
    assert out == {date(2026, 10, 1): {"call_clicks": 2}, date(2026, 10, 2): {"call_clicks": 0},
                   date(2026, 10, 3): {"call_clicks": 4}}


def test_parse_daily_all_empty():
    resp = {"multiDailyMetricTimeSeries": [{"dailyMetricTimeSeries": [
        _series("CALL_CLICKS", [(1, None), (2, None)]),
    ]}]}
    assert parse_daily(resp) == {}


def test_parse_daily_empty():
    assert parse_daily({}) == {}


def test_parse_keywords_value_and_threshold():
    resp = {
        "searchKeywordsCounts": [
            {"searchKeyword": "plumber", "insightsValue": {"value": "120"}},
            {"searchKeyword": "drain", "insightsValue": {"threshold": "15"}},
        ]
    }
    assert parse_keywords(resp) == [("plumber", 120, None), ("drain", None, 15)]


def test_daily_range():
    assert daily_range(date(2026, 10, 30), False) == (date(2026, 10, 20), date(2026, 10, 30))
    assert daily_range(date(2026, 10, 30), True)[0] == date(2025, 4, 30)


def test_keyword_months():
    assert keyword_months(date(2026, 10, 30), False) == [date(2026, 8, 1), date(2026, 9, 1)]
    months = keyword_months(date(2026, 10, 30), True)
    assert len(months) == 18
    assert months[-1] == date(2026, 9, 1)
    assert months[0] == date(2025, 4, 1)
