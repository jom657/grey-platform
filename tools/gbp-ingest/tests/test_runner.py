from datetime import date, datetime, timezone

import pytest

import gbp_ingest
from gbp_ingest import daily_range
from gbp_ingest import GbpApi, LocationError, run

TODAY = date(2026, 10, 30)
DAILY = {
    "multiDailyMetricTimeSeries": [
        {
            "dailyMetricTimeSeries": [
                {
                    "dailyMetric": "CALL_CLICKS",
                    "timeSeries": {
                        "datedValues": [
                            {"date": {"year": 2026, "month": 10, "day": 1}, "value": "5"}
                        ]
                    },
                }
            ]
        }
    ]
}
KEYWORDS = [{"searchKeyword": "plumber", "insightsValue": {"value": "120"}}]


class FakeApi:
    def __init__(self, failing=()):
        self.failing = set(failing)
        self.daily_calls = []
        self.keyword_calls = []

    def fetch_daily(self, location_id, start, end):
        if location_id in self.failing:
            raise LocationError(f"403 for {location_id}")
        self.daily_calls.append((location_id, start, end))
        return DAILY

    def fetch_keywords(self, location_id, month):
        self.keyword_calls.append((location_id, month))
        return KEYWORDS


class FakeStore:
    def __init__(self, ids, states=None):
        self.rows = [(i, loc) for i, loc in enumerate(ids, 1)]
        self.states = states or {}
        self.daily = []
        self.keywords = []
        self.successes = []
        self.errors = []

    def active_client_location_rows(self):
        return self.rows

    def state(self, location_id):
        return self.states.get(location_id)

    def upsert_daily(self, location_id, parsed):
        self.daily.append((location_id, parsed))

    def upsert_keywords(self, location_id, month, rows):
        self.keywords.append((location_id, month, rows))

    def mark_success(self, location_id, backfilled):
        self.successes.append((location_id, backfilled))

    def mark_error(self, location_id, msg):
        self.errors.append((location_id, msg))


def test_one_location_failure_does_not_stop_others():
    api, store = FakeApi(failing={"111"}), FakeStore(["111", "222"])
    summary = run(api, store, TODAY)
    assert (summary.ok, summary.failed) == (1, 1)
    assert [e[0] for e in store.errors] == ["111"]
    assert store.successes == [("222", True)]
    assert summary.rows > 0


def test_backfill_only_when_state_missing():
    ts = datetime(2026, 10, 1, tzinfo=timezone.utc)
    api = FakeApi()
    store = FakeStore(["222", "333"], states={"222": {"backfilled_at": ts}})
    run(api, store, TODAY)
    starts = {loc: start for loc, start, _ in api.daily_calls}
    assert starts["222"] == daily_range(TODAY, False)[0]
    assert starts["333"] == daily_range(TODAY, True)[0]
    assert ("222", False) in store.successes and ("333", True) in store.successes
    assert len([c for c in api.keyword_calls if c[0] == "222"]) == 2
    assert len([c for c in api.keyword_calls if c[0] == "333"]) == 2


def test_force_backfill():
    ts = datetime(2026, 10, 1, tzinfo=timezone.utc)
    api = FakeApi()
    run(api, FakeStore(["222"], states={"222": {"backfilled_at": ts}}), TODAY, force_backfill=True)
    assert api.daily_calls[0][1] == daily_range(TODAY, True)[0]


def test_dry_run_writes_nothing():
    api, store = FakeApi(failing={"111"}), FakeStore(["111", "222"])
    summary = run(api, store, TODAY, dry_run=True)
    assert (summary.ok, summary.failed) == (1, 1)
    assert not (store.daily or store.keywords or store.successes or store.errors)


def test_only_location_filter():
    api = FakeApi()
    run(api, FakeStore(["111", "222"]), TODAY, only_location="222")
    assert {c[0] for c in api.daily_calls} == {"222"}


class Resp:
    def __init__(self, status, body=None):
        self.status_code, self._body = status, body or {}
        self.text = str(self._body)

    def json(self):
        return self._body


class FakeSession:
    def __init__(self, statuses):
        self.statuses = list(statuses)
        self.gets = 0

    def post(self, url, data=None, timeout=None):
        return Resp(200, {"access_token": "tok", "expires_in": 3600})

    def get(self, url, params=None, headers=None, timeout=None):
        self.gets += 1
        return Resp(self.statuses.pop(0), {"ok": True})


def make_api(statuses):
    session = FakeSession(statuses)
    return GbpApi("id", "secret", "refresh", session=session, sleep=lambda s: None), session


def test_api_retries_5xx_then_succeeds():
    api, session = make_api([503, 429, 200])
    assert api.fetch_daily("1", TODAY, TODAY) == {"ok": True}
    assert session.gets == 3


def test_api_gives_up_after_five_tries():
    api, session = make_api([500] * 5)
    with pytest.raises(Exception):
        api.fetch_daily("1", TODAY, TODAY)
    assert session.gets == 5


def test_api_403_not_retried():
    api, session = make_api([403])
    with pytest.raises(LocationError):
        api.fetch_daily("1", TODAY, TODAY)
    assert session.gets == 1


class TokenSession(FakeSession):
    def __init__(self, token_statuses):
        super().__init__([])
        self.token_statuses = list(token_statuses)

    def post(self, url, data=None, timeout=None):
        status = self.token_statuses.pop(0)
        return Resp(status, {"access_token": "tok", "expires_in": 3600} if status == 200 else {})

    def get(self, url, params=None, headers=None, timeout=None):
        self.gets += 1
        return Resp(200, {})


def test_token_refresh_retries_then_succeeds():
    session = TokenSession([503, 200])
    api = GbpApi("id", "secret", "refresh", session=session, sleep=lambda s: None)
    assert api.access_token() == "tok"


def test_token_failure_mid_run_only_fails_that_location():
    session = TokenSession([500] * 5 + [200])
    api = GbpApi("id", "secret", "refresh", session=session, sleep=lambda s: None)
    store = FakeStore(["111", "222"])
    summary = run(api, store, TODAY)
    assert (summary.ok, summary.failed) == (1, 1)
    assert [e[0] for e in store.errors] == ["111"]
    assert store.successes == [("222", True)]


class _Cur:
    def __init__(self, conn):
        self.c = conn

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=None):
        self.c.sqls.append(sql)
        self.last = sql

    def fetchall(self):
        return [(t,) for t in gbp_ingest.MagnetStore.TABLES]

    def fetchone(self):
        if not self.c.has_column:
            return None
        return None if any(f"'{col}'" in self.last for col in self.c.missing) else (1,)


class _Conn:
    def __init__(self, has_column):
        self.has_column = has_column
        self.missing = set()
        self.sqls = []

    def cursor(self):
        return _Cur(self)

    def commit(self):
        pass


def _store(has_column):
    s = gbp_ingest.MagnetStore.__new__(gbp_ingest.MagnetStore)
    s._conn = _Conn(has_column)
    return s


def test_ensure_schema_creates_tables_and_passes():
    s = _store(True)
    s.ensure_schema()
    assert "CREATE TABLE IF NOT EXISTS gbp_daily_metrics" in s._conn.sqls[0]
    assert not any("ALTER TABLE" in q for q in s._conn.sqls)


def test_ensure_schema_missing_column_prints_alter():
    with pytest.raises(SystemExit) as exc:
        _store(False).ensure_schema()
    assert "ALTER TABLE clients ADD COLUMN IF NOT EXISTS gbp_location_ids text" in str(exc.value)


# --- credentials -------------------------------------------------------------

def _write(path, data):
    import json
    path.write_text(json.dumps(data), encoding="utf-8")


def test_load_credentials_from_files(tmp_path, monkeypatch):
    for n in ("MAGNET_DATABASE_URL", "GOOGLE_GBP_CLIENT_ID", "GOOGLE_GBP_CLIENT_SECRET",
              "GOOGLE_GBP_REFRESH_TOKEN"):
        monkeypatch.delenv(n, raising=False)
    _write(tmp_path / "credentials.json", {"host": "h", "port": 5432, "dbname": "d", "user": "u",
                                           "password": "p", "fb_app_id": "ignored"})
    _write(tmp_path / "token_info_gmb.json", {"client_id": "cid", "client_secret": "cs",
                                              "refresh_token": "rt", "token": "ignored"})
    dsn, google, _ = gbp_ingest.load_credentials(str(tmp_path))
    assert dsn == {"host": "h", "port": 5432, "dbname": "d", "user": "u", "password": "p"}
    assert google == ("cid", "cs", "rt")


def test_load_credentials_env_fallback(tmp_path, monkeypatch):
    monkeypatch.setenv("MAGNET_DATABASE_URL", "postgresql://x")
    monkeypatch.setenv("GOOGLE_GBP_CLIENT_ID", "cid")
    monkeypatch.setenv("GOOGLE_GBP_CLIENT_SECRET", "cs")
    monkeypatch.setenv("GOOGLE_GBP_REFRESH_TOKEN", "rt")
    assert gbp_ingest.load_credentials(str(tmp_path)) == ("postgresql://x", ("cid", "cs", "rt"), {})


def test_load_credentials_names_missing_key(tmp_path, monkeypatch):
    monkeypatch.delenv("MAGNET_DATABASE_URL", raising=False)
    _write(tmp_path / "credentials.json", {"host": "h", "port": 5432, "dbname": "d", "user": "u"})
    with pytest.raises(SystemExit, match="password"):
        gbp_ingest.load_credentials(str(tmp_path))


# --- several agency tokens ---------------------------------------------------

import json

from gbp_ingest import LoginRouter, TokenError, load_credentials, location_logins


class TokenApi:
    """One token: `can_read` are the locations it can reach."""

    def __init__(self, can_read=(), token_broken=False):
        self.can_read = set(can_read)
        self.token_broken = token_broken
        self.calls = []

    def _answer(self, location_id):
        self.calls.append(location_id)
        if self.token_broken:
            raise TokenError("token refresh failed")
        if location_id not in self.can_read:
            raise LocationError("403 forbidden")
        return {"from": id(self)}

    def fetch_daily(self, location_id, start, end):
        return self._answer(location_id)

    def fetch_keywords(self, location_id, month):
        return self._answer(location_id)

    def access_token(self):
        return "t"


def _write_google(path, token="rt"):
    path.write_text(json.dumps({"client_id": "c", "client_secret": "s", "refresh_token": token}))


def _write_db(path):
    path.write_text(json.dumps({"host": "h", "port": 5432, "dbname": "d", "user": "u", "password": "p"}))


def test_load_credentials_keys_agency_tokens_by_agency_id(tmp_path):
    _write_db(tmp_path / "credentials.json")
    _write_google(tmp_path / "token_info_gmb.json", "main")
    _write_google(tmp_path / "token_info_gmb_agency_b.json", "b")
    _write_google(tmp_path / "token_info_gmb_cm123.json", "a")
    _, ours, agencies = load_credentials(str(tmp_path))
    assert ours[2] == "main"
    assert {k: v[2] for k, v in agencies.items()} == {"agency_b": "b", "cm123": "a"}


def test_load_credentials_with_no_agency_files(tmp_path):
    _write_db(tmp_path / "credentials.json")
    _write_google(tmp_path / "token_info_gmb.json", "main")
    _, _, agencies = load_credentials(str(tmp_path))
    assert agencies == {}


def test_a_bad_agency_token_file_is_skipped_and_named(tmp_path, capsys):
    _write_db(tmp_path / "credentials.json")
    _write_google(tmp_path / "token_info_gmb.json", "main")
    (tmp_path / "token_info_gmb_kogan.json").write_text(json.dumps({"client_id": "c"}))
    (tmp_path / "token_info_gmb_zbroken.json").write_text("not json")
    _, _, agencies = load_credentials(str(tmp_path))
    assert agencies == {}
    err = capsys.readouterr().err
    assert "token_info_gmb_kogan.json" in err
    assert "token_info_gmb_zbroken.json" in err


def test_location_logins_follow_the_client_row_and_agency_wins_a_shared_id():
    rows = [(1, "locations/9, 8", None), (2, "9", "kogan"), (3, "7", None)]
    assert location_logins(rows) == {"9": "kogan", "8": None, "7": None}


def test_location_logins_accept_rows_without_a_login_column():
    assert location_logins([(1, "5")]) == {"5": None}


def test_router_reads_a_location_only_with_its_own_login():
    ours, kogan = TokenApi(can_read=["1", "2"]), TokenApi(can_read=["2"])
    router = LoginRouter(ours, {"kogan": kogan})
    assert router.for_login("kogan").fetch_daily("2", None, None) == {"from": id(kogan)}
    assert router.for_login(None).fetch_daily("1", None, None) == {"from": id(ours)}
    assert ours.calls == ["1"]


def test_router_never_falls_back_to_ours_for_an_agency_location():
    ours = TokenApi(can_read=["2"])
    router = LoginRouter(ours, {})
    with pytest.raises(TokenError, match="token_info_gmb_kogan.json"):
        router.for_login("kogan")
    assert ours.calls == []


def test_run_routes_each_location_and_one_missing_agency_token_fails_only_it():
    ours, kogan = FakeApi(), FakeApi()
    store = FakeStore([])
    store.rows = [(1, "1", None), (2, "2", "kogan"), (3, "3", "other")]
    summary = run(LoginRouter(ours, {"kogan": kogan}), store, TODAY, dry_run=True)
    assert (summary.ok, summary.failed) == (2, 1)
    assert {c[0] for c in ours.daily_calls} == {"1"}
    assert {c[0] for c in kogan.daily_calls} == {"2"}


def test_ensure_schema_asks_for_the_login_column():
    s = _store(True)
    s._conn.missing = {"gbp_login"}
    with pytest.raises(SystemExit) as exc:
        s.ensure_schema()
    assert "ALTER TABLE clients ADD COLUMN IF NOT EXISTS gbp_login text" in str(exc.value)
