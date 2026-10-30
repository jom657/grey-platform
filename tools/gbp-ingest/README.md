# gbp-ingest

Standalone loader that pulls Google Business Profile Performance API data (daily metrics and monthly search keywords) into the magnet Postgres. It is read-only towards Google, never talks to MagnetOS, and one failing location never stops the others.

## Setup

```bash
cd gbp-ingest   # this folder lives at tools/gbp-ingest/ in the MagnetOS repo; copy it to the vendor first
python -m venv .venv
.venv/bin/pip install -r requirements.txt     # Windows: .venv\Scripts\pip
```

Environment variables (all four required):

| Variable | Purpose |
| --- | --- |
| `MAGNET_DATABASE_URL` | Postgres URL. Needs INSERT/UPDATE on the three `gbp_*` tables and SELECT on `clients`. |
| `GOOGLE_GBP_CLIENT_ID` | Google OAuth client id |
| `GOOGLE_GBP_CLIENT_SECRET` | Google OAuth client secret |
| `GOOGLE_GBP_REFRESH_TOKEN` | Refresh token with the `business.manage` scope |

Create the tables once (needs ALTER on `clients`):

```bash
psql "$MAGNET_DATABASE_URL" -f schema.sql
```

The loader reads `clients.gbp_location_ids` (comma separated; bare ids, `locations/ID` or `accounts/A/locations/ID` all work) for active clients only.

## First run

```bash
.venv/bin/python gbp_ingest.py --backfill
```

This fetches about 18 months of daily metrics and every keyword month. Locations without a recorded backfill get it automatically on their next normal run too.

## Daily cron

Normal runs re-fetch the last 10 days and the last 2 complete months of keywords.

```
0 19 * * * cd /path/gbp-ingest && .venv/bin/python gbp_ingest.py >> gbp-ingest.log 2>&1
```

Each run prints `gbp-ingest: ok=N failed=N rows=N elapsed=Ns`. Exit code is 1 only when setup fails (env, DB, schema, token) or every location failed. Per-location errors are stored in `gbp_ingest_state.last_error`.

## Debugging

```bash
.venv/bin/python gbp_ingest.py --location 1234567890 --dry-run   # fetch and count, write nothing
.venv/bin/python gbp_ingest.py --location 1234567890             # one location only
```

## Tests

```bash
.venv/bin/python -m pytest -q    # no database or network needed
```
