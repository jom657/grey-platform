# Client dashboard (report link redesign) — design

Date: 2026-12-05. Asked by Jom, with Bryce's aDash.io dashboard as a loose reference ("no need to copy it; three pages").

Mockup (sample data, interactive, phone and desktop, light and dark): `.superpowers/mockups/client-dashboard.html` (local) and the private artifact "Client report mockup".

## Intent

The view-only link an agency sends its client (`/r/<token>`, and `/my-report` for signed-in clients) becomes a three-page client dashboard that feels premium and works on a phone.

- **As the client** (a plumber or roofer checking between jobs): in ten seconds, is it working, what did my agency do, what's next, and are we on track for what we agreed.
- **As the agency owner**: the client sees steady work, progress toward the goal, and honest context on a soft month, all in the agency's name. Never setup gaps, red alarms or platform branding.

## Goals

Three pages, as tabs (under the header on desktop, a bottom tab bar on phones):

1. **Overview** (quick view of everything):
   - The period line ("December 1 to 14, compared with the same days in November", or the finished month).
   - **Verdict**: one plain-English sentence built from the data (see Verdict), set large.
   - Four headline numbers: calls, leads, clicks from Google, website visits (or the first four available tiles), each with its change in words.
   - What improved (up to 3) beside What we did (latest 4, the total count, "See all work").
   - Goal progress: the goal sentence and the four roadmap phases with the current one filled by time; "See the plan".
   - Coming up, and the agency's latest note for the month.
2. **Analytics**:
   - A short verdict for the page.
   - Clicks from Google: clicks, times shown, average position, daily line this period against the same days last period.
   - Last 6 months as bars (clicks from Google, else profile actions), current month highlighted.
   - Searches you show up for: top searches with position and change.
   - How people reach your website: sessions by channel, plain names ("Google search", "Typed it in", "Google Maps", "Other websites", "Social media").
   - Your Google profile: directions, calls, website clicks as figures; views by where (Google search, Google Maps) and by device (phone, computer) as bars.
   - Map grid and AI visibility cards, when present (house data, as today).
3. **Work and goals**:
   - The goal as the page headline.
   - The plan: the four roadmap steps as a numbered timeline (a real sequence), current step marked "You're here: month 2 of 3", done steps filled.
   - How we'll get there (strategy text).
   - Work done for the chosen month grouped by week, newest first, every item (today's `WorkDone` data, not capped at 4).
   - Coming up.

Also: theme toggle in the header (light/dark), month picker in the header (This month + finished months; every page follows it), print stylesheet (all three pages, one after another) so a browser print gives a clean PDF.

## Non-goals

- Copying aDash's page set (no glossary, buyer journey funnel, separate GBP or rankings pages).
- A keyword rank tracker or local-pack coverage (no rank-tracking service for agencies). Rankings come from Search Console.
- A Tasks feed from the project board ("What we did" is the client-facing work).
- Monthly highlights drafts (`MonthlyHighlight` is keyed by the legacy magnet client id).
- Any change to who can open the page, to tokens or to tenancy.

## Anti-goals

- Platform brand anywhere ("Magnet", "MagnetOS", "Reporting CEO", "Agency SEO", `info@team.marketing`, brand red).
- 0 shown for a source that isn't connected or has no data: the number, row or section is left out.
- Red for declines. A decline shows in the quiet text colour with its number ("Down 4%"); good news uses the agency colour.
- Team-dashboard vocabulary (sources, "Connected", impressions, sessions, CTR). Client words: visits, times you showed up, clicks from Google, calls.

## Constraints

- Reads only stored data: analytics store through `storeAccessFor([client], { team: false })`, platform DB through `tenantDb(agencyId)`. No live fetch, no magnet DB.
- Each part has its own try (`section()`); a failed reader drops that part only.
- Colour: semantic tokens plus the agency accent (`--report-accent`) as the only hue. Light and dark.
- Client surface rules unchanged (`x-client-surface`, `no-store`, `noindex`); the no-brand test covers all three pages.
- Fonts from `src/app/fonts/` only (`next/font/local`): Instrument Serif for verdict and goal headlines, Geist for everything else (tabular numbers). No Google font downloads.
- Responsive from 360px: no horizontal scroll, 44px tap targets, bottom tab bar respects the safe area.

## Approaches

1. **Three server-rendered views on one route, `?view=overview|analytics|work` (chosen).** Tabs are links; each view renders only what it needs, so the phone loads less; the month picker keeps `view`. Print renders all three.
2. One page with client-side tabs: one load, instant switching, but the phone downloads every chart even when the client only looks at Overview.
3. Three separate routes (`/r/<token>/analytics`): cleanest URLs, but triples the token and client-surface handling in the proxy and tests.

Picked 1: one route and token path, per-view loading, simple print (`?view=all` for print, or render all when printing via the print button).

## Decisions (from Jom)

- The page is the agency's client's view-only link / report.
- Three pages: Overview (quick view of everything, highlights, summary), Analytics, and Tasks and goal tracking.
- Goals and strategy are written per client, by our team or the agency, on the client's page (portal and team client pages).
- Premium look, built with the frontend-design guidance, and works on phones.

## Design

### Visual system

- **Voice**: a calm monthly letter from the agency, not a dashboard.
- **Type**: verdict and goal headlines in Instrument Serif (34–54px, line-height 1.06, balanced); everything else Geist; numbers tabular.
- **Colour**: cool paper and ink (`bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `border-border` inside `.client-report`); the agency accent marks good news, the active tab, chart lines and the current roadmap step.
- **Layout**: one left edge, max width about 980px; open sections divided by spacing and fine rules; only the number strip and the goal box sit on cards.
- **Motion**: one entrance on Overview (verdict and number strip rise once), off under reduced motion.

### Verdict

A template sentence, no AI. Built from the same comparisons as What improved, picked in this order:

1. Calls up: "More people found you on Google this month, and N more of them called." (when clicks are also up) or "N more people called you this month."
2. Leads up: "You got N more leads this month."
3. Clicks from Google up: "More people found you on Google this month."
4. Profile actions up: "More people took action on your Google profile this month."
5. Nothing up or no comparison: "Here's how {Month} is going." (live) or "Here's how {Month} went."

Finished months use past tense. Analytics gets its own short line from the top search or traffic change, falling back to "Here's where your customers came from."

### Goal progress

- `ClientGoals.startedOn` (date, defaults to the client's creation date, editable) anchors the roadmap. Phases: 0–3 months, 3–6, 7–9 (months 6–9), 12+ (month 9 on). The current phase fills by elapsed time; earlier phases show done.
- "You're here: month M of 3" on the first phase; "month M" later.
- With no goal written, Overview leaves the goal box out and Work and goals shows only Work done and Coming up.

### Data

`ClientReport` gains:

- `goals: { goal, strategy, roadmap: { d90, m3to6, m7to9, m12 }, startedOn } | null`.
- `analytics: { gsc: { clicks, impressions, position (value, prev), daily: { day, n, prevN }[] } | null; channels: { name, sessions, share }[] | null; profile: { directions, calls, website, views: { searchPhone, searchComputer, mapsPhone, mapsComputer } } | null; history: { month, calls | leads }[] | null }`.
- `verdict: string` and `analyticsVerdict: string`.

Windows: a finished month uses `monthWindow`; the live view uses `liveWindow`. Priors follow the tile rules (no prior when the earlier period isn't covered). GA users use window totals, never summed daily users. Channel names map from GA channel groups to the plain names above; anything else goes in "Other websites".

### Goals editor

- New model `ClientGoals` (`clientAccountId` unique; `goal`, `strategy`, `roadmap90`, `roadmap3to6`, `roadmap7to9`, `roadmap12` Text nullable; `startedOn` date nullable; `updatedById`; timestamps), in `TENANT_MODELS` through `clientAccount`.
- A **Goals and strategy** card on both client pages above the work panel: goal (one line), strategy, four roadmap fields with hints, start date. One Save. Read-only in portal preview.
- Action `saveClientGoals(clientAccountId, fields, scope)` in `src/actions/agency-workspace.ts`, same auth as `saveClientPlan`. Fields trimmed, empty → null, 4,000 characters max (goal 200).

## White label

1. Whose accounts: none new; stored analytics for this client only.
2. Sender: no email.
3. Reaches the client: yes, the existing link and `/my-report`, in the agency's name only; no-brand test on every view.
4. Roles and isolation: goals edited by the agency (portal, `tenantDb`) or the team; `ClientGoals` in `TENANT_MODELS`; cross-agency test (agency B can't read or save agency A's goals by id).
5. Per-agency feature: none new.
6. Data: `analytics_*` only.
7. Agents and intake: not affected.
8. Tests: two agencies; refusal for another agency's client; brand test.

## Calls I made

- Map grid stays house-only (usually absent for agency clients); no new grid source.
- The history bars show clicks from Google per month (else Google profile actions); the store's daily series has no per-day calls, so calls can't be bucketed by month. The title names what it shows.
- Google profile views show as two pairs, where (Google search, Google Maps) and device (phone, computer); the store keeps those totals, not the four-way cross.
- Theme toggle reuses the app's next-themes setting (per browser, shared with the app on the same browser).
- `startedOn` defaults to the client's creation date so the roadmap works before anyone sets it.
- The 4 roadmap phases are fixed lengths (3, 3, 3 months, then ongoing); custom phase lengths are out.

## Left to the builder

- Exact chart sizes and the chart component per view.
- Whether the number strip shows 4 or fewer tiles at a time when sources are missing (never pad with empty tiles).
