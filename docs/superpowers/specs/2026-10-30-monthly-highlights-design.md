# Monthly Highlights (Project → Analytics) — design

Date: 2026-10-30 · Branch: `feat/gbp-analytics` · Reference: the aDash "Highlights" page the owner shared (reports.adash.io, Jet'n Drains dashboard).

**Status: approved 2026-10-31, built** (plan `docs/superpowers/plans/2026-10-31-monthly-highlights.md`). Changes while building: the organic engaged sessions / engagement rate / events lines were dropped (`ga_source_medium_data` rows are split by `page_title`; summing overcounted, 2,271 vs 1,894 real organic sessions for one client in 30 days); GBP months whose previous month predates the loader's backfill are shown without a comparison.

## Why

The project Analytics tab (commit 53b233f) answers "did this week / month get better?". Clients also expect the monthly written report agencies send: the plan we're working to, then each month's numbers in sentences with a short "what this means" paragraph, Google news that month, and the GBP and keyword wins. Today that's written by hand in another tool. We want it inside MagnetOS, filled from data we already have, with an AI first draft the team approves before the client sees it.

## Goals

- A **Highlights** section in Project → Analytics, below the existing summary, for the team and the project's CLIENT users.
- Per client: **Goal, Strategy, Roadblocks, Notes**, written by the team and shown at the top.
- Per calendar month: numbers as sentences ("Organic sessions increased by 10.1%, from 148 to 163") for Analytics, Search Console, GBP and keywords, plus a short AI-drafted paragraph per block.
- A **Google news this month** note written once by the team and shared by every client's report.
- **Clients see a month only after the team approves it.** Nothing AI-written reaches a client unreviewed.

## Non-goals (v1)

- PDF download, emailing the report, a review queue page across clients (team reviews inside each project for now; a queue is the first follow-up).
- AI-written industry news, Local Pack coverage history (we only keep today's rank snapshot), engagement time (no column in our GA data).
- Changing the existing week/month summary.

## Anti-goals

- A client ever seeing an unapproved draft or a number that isn't in our data.
- Invented numbers in AI text. Every number in a paragraph must come from that month's facts.
- Per-client retyping of the shared Google news.

## What each month contains

Months are **calendar months**, compared with the **previous calendar month** (cleaner than aDash's mismatched windows). A month becomes available once it has ended. Lines with no data are left out; a block with no lines is left out.

1. **Opening line** (fixed): "Here's how {Month YYYY} went for {business}."
2. **Website (Google Analytics)**, from the magnet DB:
   - Organic sessions: `ga_sessions_by_channel` where `channel = 'Organic Search'`.
   - Organic engaged sessions, engagement rate (engaged ÷ sessions) and events: `ga_source_medium_data` where `source_medium` ends in `/ organic`. **Builder check:** this table also carries `page_title`; confirm whether rows are per page (sums would overcount). If they are, drop these three lines rather than show wrong numbers.
   - Users, new users, returning users (users − new): `ga_key_metrics` (all channels; labeled "website users", not organic).
   - Organic share of sessions: organic ÷ all sessions in `ga_sessions_by_channel`.
3. **Google search (Search Console)**: clicks, impressions, CTR, average position (impression-weighted) from `gsc_by_date`.
4. **Keywords**: from `google_search_console`, per query, impression-weighted monthly position (positions ≤ 100):
   - moved up / moved down (change ≥ 1 place, present both months), positions gained / lost (sums), new ranking keywords (impressions this month, none last month). Reuse the keyword-movement logic in `detailed-queries.ts` (`gscSection` single-client reports) where it fits.
   - Local Pack: today's figure from the rank tracker snapshot when one exists, labeled "today", no change shown.
5. **Google Business Profile**: calls, direction requests, website clicks (and views) from `gbp_daily_metrics`, non-stale locations, calendar month. A month GBP hasn't fully reported (latest GBP date < month end) is labeled "through {date}".
6. **Google news this month**: the shared note for that month, when one exists.
7. **Sign-off** (fixed): "If you have questions or want a call, reply to your account manager or send a request from this project."

Each of blocks 2–5 shows its lines, then the approved paragraph.

## The plan at the top (Goal / Strategy / Roadblocks / Notes)

Plain text per client, edited inline by any team role, read-only for clients. Empty fields are hidden from clients ("N/A" is never printed).

## AI drafting and approval

- **Facts**: a JSON snapshot of the month's numbers (current, prior, change) is computed and stored with the draft, so approved text and the numbers shown never disagree later.
- **Draft**: one sidecar run per client per month via `runSidecarPrompt` (Max subscription), prompt carries the facts, the client's Goal/Strategy and business name; returns JSON `{ website, search, keywords, gbp }` paragraphs (missing blocks → null). Style: 2–3 sentences, plain words, honest about drops, no hype, US spelling, no em/en dashes, no banned buzzwords (reuse the blog lists where they exist).
- **Checks** before saving: every number in the text must appear in the facts (allowing rounding and "doubled"-style words is out: numbers only), word limit, banned words, dashes. One retry with the errors; still failing → status `FAILED` "Couldn't draft yet, try again".
- **When**: automatically on the **4th of each month, 18:00 UTC** (after GSC/GBP lag) for every active magnet client linked to a project (node-cron in `src/lib/scheduler.ts`, one client at a time), plus a **Draft** / **Draft again** button for the team (optional note to the AI, like email replies).
- **Review** (team, in the project tab): edit each paragraph, **Approve** (freezes text + facts, records who/when), **Draft again**, **Unapprove**. Clients only ever load `APPROVED` months.
- **States**: `DRAFTING` → `READY` / `FAILED`, then `APPROVED`. A `DRAFTING` row older than 10 min becomes `FAILED`.

## Shared Google news

One note per month (`YYYY-MM`), written by ADMIN/MANAGER in a small editor reachable from the Highlights section ("Edit this month's Google news"). Plain text with links (URLs auto-linked). Shown in every client's month once the month is approved; editing it later updates every report (it isn't frozen).

## Data (main Postgres, Prisma)

- `ClientReportBrief` — `magnetClientId Int @unique`, `goal`, `strategy`, `roadblocks`, `notes` (Text), `updatedById`, timestamps.
- `MonthlyHighlight` — `magnetClientId`, `month` (`"YYYY-MM"`), `status`, `facts Json`, `paragraphs Json` (AI draft), `edited Json?` (team edits), `error`, `teamNote`, `draftedAt`, `approvedAt`, `approvedById`; `@@unique([magnetClientId, month])`.
- `IndustryUpdate` — `month String @unique`, `body Text`, `updatedById`, timestamps.

Keyed by `magnetClientId`, the same key analytics uses. Migration written with the Write tool (no BOM).

## Access

- Read: same rule as the project Analytics tab (`getProjectAnalyticsSummary`): ADMIN/MANAGER, project owner/members, or the project's CLIENT users; clients get approved months only and never `teamNote`, `error` or drafts.
- Write brief / draft / edit / approve: team roles (ADMIN, MANAGER, MEMBER) on that project; CLIENT never (`rejectIfClient`).
- Google news: ADMIN/MANAGER.

## UI

Below the summary in `ProjectAnalyticsSummaryTab`, a **Highlights** section in the same visual language (cards, tone colors, plain copy):

- **Our plan** card: Goal, Strategy, Roadblocks, Notes (team: inline edit).
- **Month picker** (newest first; clients: approved months only; team: every finished month with a status chip: Not drafted / Drafting / Ready to review / Approved / Failed).
- **Month report**: blocks as above, each a short list of change lines (tone-colored arrow, matching the summary's ledger) then the paragraph. Team sees edit fields + Approve / Draft again on a non-approved month.
- Empty states: client with no approved month: "Your first monthly highlights will appear here after {Month} ends." Team on an undrafted month: **Draft highlights**.

## Left to the builder

Exact component split, prompt wording, the cron registration detail, how keyword-movement code is shared, and the test layout (facts builder + number check + validator get unit tests; queries checked read-only against magnet).

## Calls I made (owner can change)

- Calendar months vs previous calendar month; month available after it ends; auto draft on the 4th.
- Facts frozen at approval; Google news not frozen.
- Engagement time and Local Pack history left out (no data); GA user counts are all-channel, labeled as such.
- No review queue in v1; reviewing happens per project.
