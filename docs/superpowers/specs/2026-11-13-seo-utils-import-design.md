# SEO Utils import: map grids, AI answers, indexing

Status: ready for approval, 2026-11-13.

## Why

The team already runs **SEO Utils** (desktop app, $69 licence) on the sidecar server `srv1176248`, open around the clock as the `seo-utils` systemd user service of `rdpuser`. It checks clients' Google Maps rankings on a grid every month (about 60 active grid reports, last run Nov 1), asks ChatGPT / Google AI Mode / AI Overviews about each client every week (41 reports, last run Nov 9) and inspects pages in Google's index every day (38 sites, last run Nov 12). All of it is paid for on our DataForSEO key and sits in one SQLite file that nothing else reads.

MagnetOS shows none of it. The project Analytics tab, Monthly highlights and SEO Fixes would all be better with it, and building our own grid / AI / indexing checkers would repeat what SEO Utils already does well (CLAUDE.md "Reuse before building": SEO Utils is the proven tool, we only read it).

This replaces the earlier idea of building our own rank tracker (open-seo-style). The website (organic) rank tracker inside SEO Utils mostly stopped in June 2026 (28 of 33 reports idle, no map pack setup), so it is **out of scope** until the team restarts it.

## Goals

1. **Map rankings** per client in MagnetOS: per keyword, average grid rank, how many grid points rank in the top 3, change vs the previous run and vs about a month earlier, and the businesses that beat the client most.
2. **AI answers** per client: for each AI engine, how many of the client's tracked questions mention the business, its average position when mentioned, and change over time.
3. **Indexing** per client: pages indexed vs submitted over time, and which pages Google isn't indexing and why.
4. Feed these into the project Analytics tab, Monthly highlights and SEO Fixes.

## Non-goals

- Changing anything in SEO Utils from MagnetOS (no creating reports, keywords or runs). The team keeps configuring SEO Utils itself.
- The SEO Utils website rank tracker, reviews, NAP finder, internal links, GSC rank tracker, GA4 / Search Console copies, log analysis, DataForSEO spend. Empty, stopped, or MagnetOS already has the data.
- A new `/analytics` source tab in this project (maybe later; see "Later").
- Alerting when the import stops (owner's standing choice for loaders: no alerting; the cards show a "last updated" date instead).

## Anti-goals (would make this a failure even if it works)

- Anything that can **write to, lock, or slow down** the live SEO Utils database and break the app the team uses daily.
- Any path that can return SEO Utils' secrets. The same file holds Google OAuth tokens, service-account keys, proxy logins, SMTP and WordPress passwords, IndexNow / Bing keys and storage credentials.
- Showing a client numbers that belong to another client because a report was matched wrongly.

## Facts about the source (verified 2026-11-13, read-only)

- Live file: `/home/rdpuser/.seo-utils/seo-utils.db` (SQLite, WAL mode, ~30 GB, mostly saved SERP pages). Copies under `backups/` and `/root/.seo-utils/` are stale; ignore them. One workspace (`workspaces.id = 1`, "Default").
- **Grid** tables: `google_business_rank_tracker_reports` (`id`, `name`, `place_id` = the client's Google Place ID like `ChIJ…`, `center_lat/lng`, `grid_size`, `spacing`, `unit`, `schedule` one-time / weekly / monthly), `…_keywords` (`keyword`, `disabled`), `…_snapshots` (`id`, `report_id`, `total_grid_points`, `total_keywords`, `is_pending`, `created_at`), `…_snapshot_items` (`snapshot_id`, `keyword`, `lat`, `lng`, `rank` 1–20, `place_id`, `c_id`, `title`, `rating` as a JSON blob `{value, votes_count}`, `category`, `is_claimed`, …). 11.4 M item rows. Example: one weekly 9×9 snapshot with 14 keywords has 21,691 items; the client (items where `place_id` = report `place_id`) appears in 1,055 of the 1,134 point×keyword cells; a missing cell means "not in the top 20 at that point".
- Several grid reports can belong to one client (multiple locations, e.g. Premium Garage Door ×4, Bighorn Plumbing ×3), and there are duplicates and one-time / test reports (Rodent Control ×6, "corrected CID" copies). Report names are free text, often "Business, Street, City, ST, USA".
- **AI** tables: `llm_rank_tracker_reports` (`id`, `schedule` in days, mostly 7; `geo_target`; no name column), `…_brand_variants` (business names and usually the website, e.g. `Believe Plumbing | https://callbelieveplumbing.com/`), `…_search_terms`, `…_ai_engines` (`chatgpt`, `chatgpt-web-search`, `google-ai-mode`, `google-ai-overview`), `…_snapshots` (`id`, `report_id`, `ran_on`), `…_responses` (`snapshot_id`, `search_term`, `ai_engine`, `content`), `…_positions` (`response_id`, `position`, `is_brand`, `name`, `domain`, `sentiment`). **`is_brand` is loose**: report 2 (brand "Rodent Control") marks a competitor, "360 Rodent Control", as the brand.
- **Indexing** tables: `site_urls` (one row per page: `url`, `domain`, `indexed` 0/1, `coverage_state` like "Submitted and indexed" / "Crawled - currently not indexed" / "Not found (404)", `verdict`, `google_canonical`, `user_canonical`, `last_crawl_time`, `last_inspected_at`; 4,195 pages, 38 domains), `indexing_daily_snapshots` (`domain` like `https://discountdoorservice.com/`, `sitemap_id`, `date`, `submitted_count`, `indexed_count`; one row per sitemap per day).

## The decided design

### 1. A read-only bridge on the SEO Utils server

A small service on `srv1176248`, deployed like the vault-bridge (code in the `magnetos-claude-sidecar` repo as `seo-utils-bridge/`, its own subdomain behind the existing host-mode Traefik, secrets in `/etc/seo-utils-bridge/bridge.env`, a runbook in this repo's `docs/`).

- Opens the live file **read-only** (`mode=ro`), never holds a write transaction, never runs `VACUUM`/`PRAGMA` changes, and keeps queries short so the app's writes and checkpoints are never blocked. If the file is busy, it retries briefly and then answers "try later"; it never waits long.
- Answers only a **fixed list of endpoints**, each a fixed query against the grid, AI and indexing tables listed above (plus `workspaces` if needed). No endpoint takes SQL, table names or column names from the caller. The secrets tables are never queried.
- **Incremental:** list endpoints take a cursor (snapshot id or date) and return only newer rows, so the nightly pull never rescans 11 M items. A grid snapshot is returned already summarised (see section 3) rather than as 21 k raw rows.
- Bearer token (one secret, `SEO_UTILS_BRIDGE_TOKEN`), HTTPS only, team-facing data only.
- Skips snapshots still running (`is_pending = 1`).

### 2. Matching SEO Utils reports to MagnetOS clients

A MagnetOS table links each SEO Utils source to one `ClientAccount`: kind (`GRID` / `AI` / `INDEXING`), the source key (grid report id, AI report id, or site domain), a label (the report name or domain), status (`SUGGESTED` / `CONFIRMED` / `IGNORED`) and who confirmed it. A source links to at most one client; a client can have several sources of each kind (several locations, several sitemaps).

- **Suggestions** are made automatically:
  - AI and indexing by **website domain**: the domain in the AI brand variants or the indexing `domain`, normalised (no scheme, no `www.`, no trailing slash) against `ClientAccount.website`.
  - Grid by **Google Place ID**: the report's `place_id` against the client's GBP locations' `placeId` (read through the existing `getClientGbpLocations`, which already returns `placeId`); where that gives nothing, by business name against the client's name.
- **Only confirmed links show data anywhere.** The team confirms or fixes suggestions once on a matching page (Tools, team-only; the builder picks where it sits, e.g. its own Tools page), and can mark junk / test / duplicate reports as ignored. New SEO Utils reports appear there as suggestions after the next pull.
- *(Call made in the design, not by the owner)* **Every team role** (ADMIN / MANAGER / MEMBER) can confirm, change or ignore a link, like Agencies. Every change is kept (who, when, old → new) so a wrong link can be traced. CLIENT never.
- Only **active** clients are suggested (`ClientAccount.status` ACTIVE).

### 3. What MagnetOS stores (its own Postgres, refreshed nightly)

Imported rows are keyed by the SEO Utils snapshot / page / day so re-pulling is safe (upsert, no duplicates). *(Call made while planning)* Runs are stored for every SEO Utils report, linked or not, so confirming a link shows its history at once; they are shown only through confirmed house-client links. What is stored:

- **Grid run** (one per SEO Utils snapshot): date, grid size, point count, keyword count. Per keyword: the client's rank at each grid point (compact, so a heat-map grid can be drawn later), **average rank** (a point where the client is missing counts as 21), **points in the top 3**, **points in the top 10**, points found at all. Per run: the **top 5 competitors** by how many grid points they beat the client in the top 3 (name, place id, rating, review count, average rank).
- **AI run** (one per SEO Utils AI snapshot): date. Per engine: questions asked, questions where the business is mentioned, average position when mentioned. Plus the top 5 other businesses mentioned most. **"Mentioned" is decided by MagnetOS, not SEO Utils' `is_brand`:** a position counts as the client when its domain matches the client's website domain, or its name equals one of the report's brand variants after normalising case, punctuation and "LLC/Inc/Co". This avoids the loose `is_brand` matches.
- **Indexing day** (one per client per date): submitted and indexed, summed across that site's sitemaps. **Indexing page** (current state only, upserted): URL, indexed, coverage state, canonical mismatch, last crawl, last inspected.

The nightly MagnetOS job runs after the SEO Utils daily work (time is the builder's call, after 19:00 UTC), pulls everything new since its cursors, and records a last-success time per kind. If the bridge is down, nothing is deleted; the cards keep the last data and show its date.

### 4. Where it shows

**Project → Analytics tab** (`src/components/project/project-analytics/`):
- **Map rankings** card: the latest grid run per linked location (location picker when there are several). Per keyword: average rank and points in the top 3, each with the change vs the previous run and vs the run closest to 30 days earlier. Below it, the businesses that beat the client most. Last run date shown.
- **AI answers** card: per engine, "mentioned in N of M questions", average position, change vs the previous run and vs about 30 days earlier. Last run date shown.
- **Pages indexed** row in the existing metrics ledger, with its trend (same 12-bucket style as the others), plus a team-only **"Pages Google isn't indexing"** list grouped by reason (coverage state), each with the URL.
- Week / Month toggle: map and AI cards always compare to the previous run and to ~30 days earlier (their own cadence), not to the toggle's window; the indexing trend follows the toggle like the other ledger rows.

*(Call made in the design)* The cards follow the tab's existing gating: they appear on projects linked to analytics (`magnetClientId` set), found through the project's client account. Projects without an analytics link keep today's empty state; the tab's gating is not reworked in this project.

**Who sees what:** the team sees everything. The project's CLIENT users see the Map rankings card **without competitor names** and the AI answers card **without other businesses' names**, and do not see the indexing list (team-only, like the health hints). Enforced in the server action, not only hidden in the UI.

**Monthly highlights** (`src/lib/highlights/`):
- `buildMonthFacts` gains: map rankings (the last grid run inside the month vs the last one inside the previous month, per keyword average rank and points in the top 3), AI answers (mentions per engine, same month-vs-month rule) and indexing (indexed pages on the last day of each month).
- *(Call made in the design)* **Several locations:** the facts carry, per location (at most 3: those with the most keywords), two summary numbers for the month vs the previous month: the average rank across all its keywords, and the share of point × keyword cells in the top 3. Plus the up to 3 keywords that moved most (up or down) per location. Per-keyword numbers for every keyword stay on the project card, not in the paragraph, so it stays readable.
- When a client has a confirmed grid, its map numbers replace today's "Local Pack today" sentence from the old rank-tracker snapshot. Clients with no grid keep today's behaviour.
- The new numbers go through the existing `factsToLines` → draft → `validateParagraphs` path (every number in a paragraph must be in the facts). The paragraph shape (`website / search / keywords / gbp`) is the builder's call: map numbers fit the `gbp` paragraph, AI answers fit `search`; adding blocks is fine if it reads better.
- Facts stay frozen on the row as today; already drafted or approved months are not touched.

**SEO Fixes** (`src/lib/seo-autopilot/`):
- The decay check uses the stored coverage state for a page when it exists and was inspected in the last 14 days (real Google data: "Crawled - currently not indexed", 404, redirect, noindex, canonical elsewhere). Same fix types and panel as today, with Google's reason shown.
- *(Call made in the design)* When they disagree: if the live read finds a problem (404, noindex, canonical elsewhere), the live reason wins, as today. If the live read looks fine but fresh Google data says the page isn't indexed, the page becomes **Check indexing** (with Google's reason) instead of a refresh. A page is never dropped because Google's data says "indexed". Older Google data (> 14 days) is shown as context only and changes nothing.

### 5. Order of work (each ships on its own)

1. Bridge + matching page + **map grids** (import, project card, Monthly highlights).
2. **Indexing** (import, ledger row + list, SEO Fixes).
3. **AI answers** (import, project card, Monthly highlights).

## White label

SEO Utils runs on Magnet's DataForSEO key and is configured by our team. In v1 **only house-agency clients can be linked** (matching suggests and accepts only clients of `HOUSE_AGENCY_ID`), so no white-label client's data is read or shown. Nothing here reaches a client automatically: data shows only inside the portal for house clients and in Monthly highlights, which already follows the white-label rules. If agencies should get this later, it becomes a feature key (`tool:seo-utils`) enforced in the import and the actions. **Owner's decision (2026-11-13): house clients only in v1.** The import, the matching page and every read action refuse white-label clients server-side, with a test that a white-label client can't be linked and shows nothing.

## Constraints

- Same database for dev and prod: the Prisma migration is additive (new tables only) and written with the Write tool (no BOM).
- MagnetOS never connects to the SQLite file directly; only through the bridge.
- Single Railway instance: the nightly job lives in `src/lib/scheduler.ts` like the others.
- Bridge unset (`SEO_UTILS_BRIDGE_URL` / token missing) → import is a silent no-op and the cards don't render, same as other optional integrations.
- UI in both light and dark mode, following `docs/ui-patterns.md` and the existing project Analytics cards.
- New rules section in `.claude/rules/analytics.md` (or a new rules file) plus the CLAUDE.md feature index row, and env vars in `docs/environment-variables.md`.

## Left to the builder

- Bridge language and framework (Python stdlib `sqlite3` + a small HTTP server and Node + `better-sqlite3` both fit; must satisfy the read-only and no-blocking rules), endpoint shapes, page sizes.
- Exact table and column names in MagnetOS, the matching page's location and layout, the nightly time.
- How the grid heat map data is encoded (only stored in v1, not drawn).
- Normalisation details for domains and business names, as long as they follow the rules above.

## Later (not in this project)

- Draw the grid heat map on the project tab.
- An `/analytics` "Map rankings" source tab across clients.
- The website rank tracker, if the team restarts it in SEO Utils with the business name set (map pack detection).
- Agencies (`tool:seo-utils`).
