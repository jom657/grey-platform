# AI Visibility: do AI assistants recommend the client? (design)

Date: 2026-12-11. Owner decisions: Jom, 2026-12-11 (engines, question count, feature switch, engine names on client surfaces). Replaces the on-demand LLM visibility tab (`src/lib/agents/llm-visibility/`).

## Why

Bryce (Agency SEO, first white-label customer) put rank tracking including AI search visibility in his priorities, and the landing page already promises "AI search visibility". Today's tab can't back that promise:

- It runs only when a tab opens with no snapshot, or on Refresh. Snapshots never expire, and there's no history or trend.
- It asks 4 questions to whichever of Claude Haiku / GPT-4.1 mini / Gemini Flash have keys (often one). It uses training data only, not live search.
- Brand matching is a loose substring of the name's first word, so a test client scored 100%.

Wanted: a monthly measurement of whether search-backed AI assistants name or link the client for the questions its customers ask, kept as history, good enough to put on the client's report.

## Goals

1. **A monthly scheduled check per client**, kept in the platform database, with a month-by-month trend. On-demand Refresh stays.
2. **Search-backed AI answers** from the engines customers use: ChatGPT (with web search), Gemini and Google AI Mode, through DataForSEO on the platform account (existing client and credentials).
3. **Up to 10 questions per client**, built from the client's services × service areas (Client Brain).
4. **Strict matching:** the client's website domain, or its full business name / Business Profile name as a whole phrase.
5. **A per-agency feature switch** `tool:ai-visibility`, off by default, enforced server-side.
6. **No vendor or model names on client surfaces.** Engine names (ChatGPT, Gemini, Google AI Mode) are allowed and shown (Jom, 2026-12-11), because they are what's being measured. "DataForSEO", model versions ("gpt-4o", "Fast") and costs never reach agency or client surfaces.
7. **An AI visibility block on the client report**, inside "Found on Google", frozen at publish like the other report parts.

## Non-goals

- Perplexity, Claude, Copilot or Grok answers (DataForSEO's scraper offers only ChatGPT and Gemini, and AI Mode comes from its SERP API). They can be added later as new engines.
- Writing the questions with an LLM. Templates are cheaper, stable month to month (so the trend compares like with like) and need no sidecar.
- City-precise geolocation of the engines. Questions name the city; the engines run at country level, United States (same as the Rank Tracker). Non-US agencies are a later change.
- Advice on how to improve ("GEO recommendations"). Agency staff see the competitors and cited sites, which is the raw material.
- An agency spend view for this feature. Cost is stored per run and shown to the platform team only.

## Anti-goals (a failure even if it works)

- A score that flatters: a client counted as "found" because a common word of its name appears.
- A client report that names the platform, DataForSEO, or a model version, or shows another business's name as "your competitor".
- Spending money without the agency's feature being on, or more than once per client per 24 h on Refresh.
- A trend that compares different question sets month to month for no reason.

## Approaches considered

1. **DataForSEO search-backed engines + the map-grids pattern (chosen).** One provider we already pay and hold credentials for. ChatGPT, Gemini and AI Mode answers with their cited sources and, for ChatGPT, structured brand entities. About $0.004 a call. Reuses map grids' shape: feature key off by default, a daily sweep with a 30-day cadence only under `live`, run rows for history, a client-safe view, a "Found on Google" block.
2. **Keep the direct model APIs (Anthropic / OpenAI / OpenRouter).** Rejected: training-data answers aren't what customers see, and the result depends on which keys exist.
3. **Adopt an open-source tracker.** Searched (CLAUDE.md "Reuse before building"): [elmohq/elmo](https://github.com/elmohq/elmo) (MIT), [danishashko/geo-aeo-tracker](https://github.com/danishashko/geo-aeo-tracker) (Bright Data scrapers + OpenRouter), canonry, promptbeacon (Python). All are standalone platforms with their own scraping and storage. Adopting one means a second app, a second scraping vendor and no tenant isolation. Rejected; we borrow the ideas (domain and entity matching, share of voice, cited-source lists) and build on DataForSEO.

## The LLM rule (CLAUDE.md sidecar rule)

This feature makes **no LLM text calls of its own**. Questions come from templates; matching is deterministic. The engines' answers are the measurement itself (what ChatGPT, Gemini and Google AI Mode tell a customer). They are fetched through DataForSEO and are not text generation for the feature, so the sidecar rule doesn't apply to them. The old provider-layer calls (`getProvider`, `getSystemDefaultLLM`) are removed.

## Cost

| | |
|---|---|
| Per call (live) | $0.004 (ChatGPT scraper, Gemini scraper, AI Mode SERP) |
| Per client per month | up to 10 questions × 3 engines = 30 calls ≈ **$0.12** |
| 75 clients | ≈ $9 / month, plus Refreshes (each ≈ $0.12) |

Live mode (one POST, answer in the response) is used for simplicity. The standard queue ($0.0012) would cut cost by about 70% but needs a post-then-poll worker; noted as a later saving.

## Data

### New model `AiVisibilityRun`

One row per check of one client.

| Field | Type | Notes |
|---|---|---|
| `id` | String cuid | |
| `clientAccountId` | String → ClientAccount (cascade) | tenant path `clientAccount` |
| `trigger` | enum `AiVisibilityTrigger` SCHEDULED / MANUAL | |
| `status` | enum `AiVisibilityStatus` RUNNING / DONE / FAILED | |
| `startedAt` | DateTime default now | |
| `finishedAt` | DateTime? | |
| `answers` | Int default 0 | answers received (question × engine cells that came back) |
| `found` | Int default 0 | answers that name or link the client |
| `score` | Float? | `found / answers` on DONE |
| `results` | Json? | `AiVisibilityResults`, below |
| `costUsd` | Float? | sum of call costs; platform team only |
| `error` | String? | raw provider error; platform team only |
| `createdById` | String? | who pressed Refresh |

Indexes `(clientAccountId, startedAt)`. Added to `TENANT_MODELS` (`model-paths.ts`: `AiVisibilityRun: ["clientAccount", "clientAccountId", "ClientAccount"]`). Migration written with the Write tool.

`results` (validated with zod on read, `src/lib/ai-visibility/types.ts`):

```ts
type AiEngine = "chatgpt" | "gemini" | "ai_mode";
type AiVisibilityResults = {
  v: 1;
  brand: { names: string[]; domain: string | null };   // what was matched
  questions: {
    text: string;
    service: string;
    city: string | null;
    cells: {
      engine: AiEngine;
      status: "ok" | "error";
      found: boolean;
      how: "link" | "name" | null;     // link wins when both
      snippet: string | null;          // ≤240 chars around the match
      named: string[];                 // other businesses named (≤10)
      sources: string[];               // cited domains, client's excluded (≤10)
    }[];
  }[];
  engines: { engine: AiEngine; answers: number; found: number }[];
};
```

The old `AnalyticsSnapshot` rows with feature `llm-visibility` stay in the table (harmless) but nothing reads them. `"llm-visibility"` is removed from `SnapshotFeature`.

### Report content

`ReportContentV1` gets an optional `aiVisibility?: ReportAiVisibility | null` (older reports have none and show no block):

```ts
type ReportAiVisibility = {
  found: number; answers: number;          // this check
  prevScore: number | null;                // previous month's check, 0..1
  engines: { engine: AiEngine; found: number; answers: number }[];
  foundFor: string[];                      // ≤3 question texts where found
  checkedOn: string;                       // YYYY-MM-DD
  shown: boolean;                          // agency can hide it in a draft
};
```

## Questions

`buildQuestions(client)` (`src/lib/ai-visibility/questions.ts`, pure):

- **Services:** `brain.serviceList` in order (the client's own services, not `ClientAccount.services`, which is the agency packages they buy).
- **Cities:** `brain.serviceAreas` in order; else `ClientAccount.serviceArea` split on commas, semicolons and new lines; else the city in `ClientAccount.address` ("…, Austin, TX 78701" → "Austin, TX"); else none.
- **Pairs:** walk services × cities round-robin (service 1 × city 1, service 2 × city 1, …, then city 2) so 10 questions cover as many services as possible. Two templates alternate by index:
  - `Who's the best company for {service} in {city}?`
  - `Can you recommend someone for {service} near {city}?`
  - With no city: `Who's the best company for {service} near me?` / `Can you recommend a good company for {service}?`
- **Cap:** 10 (`AI_VISIBILITY_MAX_QUESTIONS`). Deduped case-insensitively.
- **No services → no check.** The tab shows "Add the client's services in the Client Brain to start AI visibility checks" (agency staff and the team; linked to the client's Brain), and the sweep skips the client.

The same Brain gives the same questions every month, so the trend compares like with like. Editing services changes them; that's expected.

## Engines

`src/lib/dataforseo/ai-answers.ts`, each through `dfsPost` and returning a normalised answer `{ text, links: {url, domain, title}[], entities: {title, domains: string[]}[], cost }`:

- **ChatGPT:** `POST /v3/ai_optimization/chat_gpt/llm_scraper/live/advanced`, `{ keyword, location_code: 2840, language_code: "en", force_web_search: true }`. Text = `result.markdown`; links = `sources[]` + `search_results[]` + items' sources; entities = `brand_entities[]` (title, urls) + `chat_gpt_local_businesses` items (title, domain).
- **Gemini:** `POST /v3/ai_optimization/gemini/llm_scraper/live/advanced`, `{ keyword, location_code: 2840, language_code: "en" }`. Text = `markdown`; links = `sources[]` + items' sources.
- **Google AI Mode:** `POST /v3/serp/google/ai_mode/live/advanced`, `{ keyword, location_code: 2840, language_code: "en", device: "desktop" }`. Text = the `ai_overview` item's `markdown`; links = every `references[]` (domain, url, title). No `ai_overview` item = an answer that doesn't name anyone (status ok, found false).

Field names were taken from the DataForSEO docs on 2026-12-11. Parsers tolerate missing fields (empty arrays, empty text). A task-level `status_code >= 40000` or no `result` is a failed call. Model names in responses are dropped at parse time and never stored.

## Matching

`src/lib/ai-visibility/match.ts`, pure:

- **Domain:** registrable host of `ClientAccount.website` (lowercase, no `www.`). An answer **links** the client when any link or entity URL host equals the domain or ends with `.domain`, or the bare domain appears in the text.
- **Names:** `ClientAccount.businessName` plus every `GbpLocationLink.title` of the client, deduped. Normalised: lowercase, `&` → `and`, punctuation → space, legal suffixes dropped (`llc inc co corp corporation ltd pllc pc`), a leading `the` dropped, whitespace collapsed. An answer **names** the client when the normalised answer text contains the normalised name as a whole phrase (word boundaries), or an entity title normalises to the same name.
  - A one-word normalised name counts only if it is at least 5 characters and isn't a generic word (a stop list of trade and place words, plus the words of the question itself). This is the fix for the 100% test client.
- **Found** = links or names; `how` = "link" if it links, else "name".
- **Snippet:** the sentence containing the first match, ≤240 characters; null for a link-only match outside the text.
- **Named others:** entity titles (ChatGPT) and `brain.competitorList` names found in the text, client excluded, deduped, ≤10.
- **Sources:** distinct link domains, client excluded, ≤10.

## Running

`src/lib/ai-visibility/runner.ts` follows `src/lib/map-grids/runner.ts`:

- **`startAiVisibilityRun(clientAccountId, userId | null, { scheduled })`** checks, in order: DataForSEO configured; client ACTIVE; agency has `tool:ai-visibility`; questions buildable. Then inside a transaction with a row lock on the client:
  - a RUNNING run newer than 20 min blocks ("A check is already running"); older ones are marked FAILED "Check timed out";
  - for MANUAL, a DONE run in the last 24 h blocks ("You can refresh once a day; next after {time}"). A FAILED run doesn't count.
  - It creates a RUNNING row and returns its id. The work then runs detached (`void executeAiVisibilityRun(id)`), as map grids does.
- **`executeAiVisibilityRun(runId)`:** every question × engine call, concurrency 6, each failed call retried once. The run is **DONE when at least half the cells answered**: the score covers answered cells and failed cells show as "no answer". Otherwise FAILED with the first error. The DONE/FAILED write applies only while the row is still RUNNING.
- **`runDueAiVisibility()`** (daily beat, `src/lib/scheduler.ts`, cron `45 9 * * *` UTC, `recordBeat("ai-visibility")`, only where schedulers run, i.e. `OUTBOUND_MODE=live`). **One check per calendar month (UTC), early in the month** (builder's call after review: a 30-day cadence drifts and skips months). A client is due when all of these hold:
  - it's ACTIVE, its agency has the feature on, and its questions are buildable;
  - it has no DONE run in the current calendar month;
  - it has no FAILED run in the last 3 days;
  - it has fewer than two FAILED scheduled runs this month.

  After two failures the tab shows "Checks paused after two failures this month; press Refresh to try again" until a run succeeds, and the next month starts fresh. A Refresh in a month counts as that month's check. The sweep runs one client at a time, and one client's error never stops it.

Refresh works in any `OUTBOUND_MODE` as long as DataForSEO is configured (a paid read, not a send; same as map grids Run now).

## Access (white label)

- **Whose accounts?** The platform's DataForSEO login (`DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD`), like the Rank Tracker and map grids. There's no agency-level DataForSEO connection, so the account resolver doesn't apply: it's a platform service.
- **Sender:** none. It sends nothing; the report email that links to the report is unchanged.
- **Reaches the client?** Yes, as part of the report (Overview → Found on Google) and the client's Analytics AI Visibility tab, in the agency's name. Nothing names the platform, DataForSEO or a model version.
- **Roles and tenant isolation:**
  - Reads go through `requireOneClientWithAccess` (existing). Agencies read through `tenantDb(agencyId)`; the report reads through `tenantDb(agencyId)`.
  - **Refresh** needs write rights: team ADMIN/MANAGER, agency staff, team viewer with write (`assertMayRunLive`). CLIENT users can't refresh.
  - Agency B can't read or refresh agency A's client: `requireOneClientWithAccess` rejects it, and the run lookup goes through `tenantDb`.
- **Per-agency feature:** `tool:ai-visibility` (label "AI visibility"), in `TOOL_FEATURES`, not in `DEFAULT_AGENCY_FEATURES`. Checked server-side by `agencyHasAiVisibility(agencyId)` in the read action, Refresh, the sweep and the report reader. Feature off:
  - the tab is hidden for agency and client users;
  - the team sees "AI visibility is off for this agency";
  - the report has no block;
  - existing runs are kept but not shown.
- **Data:** platform database only; no magnet DB.
- **Agents:** none.
- **Tests:** two agencies (one with the feature, one without; a cross-agency read and refresh refused), an `OUTBOUND_MODE=off` sweep that starts nothing (schedulers don't run), and no vendor or model names in the client view or the report payload.

## What each viewer sees

`src/lib/ai-visibility/view.ts` builds an `AiVisibilityView` from the latest runs with three levels:

| | Team | Agency staff / team viewer | Client user + report |
|---|---|---|---|
| Score, change vs previous month, trend (latest DONE run per month, ≤12) | yes | yes | yes |
| Engine split (ChatGPT / Gemini / Google AI Mode) | yes | yes | yes |
| Question grid (found by link / by name / not / no answer) | yes | yes | yes |
| Snippets | yes | yes | no |
| Other businesses named, cited sites | yes | yes | no |
| Refresh, next check date, running state | yes (write) | yes (write) | no |
| Error | raw | neutral ("The last check failed. Try Refresh later.") | none |
| Cost | yes | no | no |

## UI

**Analytics → AI Visibility tab** (`LlmVisibilityView` rewritten as `AiVisibilityView.tsx`; registry id `llmVisibility` kept so links and tests hold, label stays "AI Visibility"). Reads with `getAiVisibility(clientId)` (no paid call, ever); Refresh calls `refreshAiVisibility(clientId)` and polls `getAiVisibility` every 5 s while a run is RUNNING. Layout, top to bottom:

```
AI Visibility                                   Updated Dec 3 · Next check Jan 2  [Refresh]
┌──────────────────────────┐ ┌────────┐ ┌────────┐ ┌──────────────┐
│ 37%  of AI answers        │ │ChatGPT │ │ Gemini │ │Google AI Mode│
│ recommend you  ▲ 12 pts   │ │ 4 / 10 │ │ 2 / 10 │ │    5 / 10    │
│ ▁▂▂▄▅ (monthly trend)     │ └────────┘ └────────┘ └──────────────┘
└──────────────────────────┘
Question                                  ChatGPT   Gemini   Google AI Mode
Who's the best company for roof repair in…   ● Linked  ○        ● Named
…
Also recommended (staff)        Most cited sites (staff)
Acme Roofing · 6                yelp.com · 9
```

- Found by link is a filled accent dot labelled "Linked", by name "Named", not found a hollow dot, no answer a dash with a tooltip.
- Clicking a row (staff) shows the snippets.
- Semantic tokens only; light and dark mode; fits 375 px (the grid scrolls sideways inside its card, not the page).
- Empty states:
  - no run yet: "No AI visibility check yet." with Refresh (write) or "The first check runs soon." (read-only);
  - no services: link to the Client Brain;
  - feature off: team-only notice;
  - not configured: team "DataForSEO isn't set up on this server", agency "AI visibility isn't available yet".

Team project Analytics tab, `/analytics` and `/portal/analytics` all render this same tab through `AnalyticsOverviewView`. The tab is hidden for client users and agencies when the feature is off.

**Client report:** Overview → `FoundSection` gets an "In AI answers" sub-block after the map summary. It shows:

- the big figure "Recommended in 4 of 10 AI answers";
- the change since last month in points;
- three small engine counts;
- "Found for:" with up to 3 questions.

It reads `report.aiVisibility`. It shows in the PDF (`view=all`). With no data the sub-block is absent, and `FoundSection` still renders when only this part exists.

**Where the report data comes from:**

- live / built months: `readReportAiVisibility(agencyId, clientAccountId, until?)` (`src/lib/ai-visibility/report.ts`, `tenantDb`, feature check). It uses the newest DONE run up to `until` (a period's end; the live report passes none). If that run is more than 45 days before `until`, it's left out (stale). `prevScore` comes from the newest DONE run in an earlier calendar month than that run's. The block always shows its `checkedOn` date ("Checked Dec 2"), so a check from early in the month is never passed off as anything else. These are the builder's calls after review.
- `buildSnapshot` freezes it into `ReportContentV1.aiVisibility` at draft/refresh, so publish freezes it.
- **The agency can hide it in a draft** (builder's call after review, matching the headline tiles' `shown`): `ReportAiVisibility.shown` (default true). The editor gets a "Show AI visibility" checkbox in the headline area. `applyEdits` accepts it, and a draft refresh keeps it. A published report with `shown: false` has no block.
- `publishedToReport` passes it through. **Frozen means frozen:** a published report keeps its block even if the agency later turns the feature off; only live and draft reads check the feature.
- `loadClientLinkReport` attaches it for unpublished months (published months use the frozen copy).
- A failed read leaves only this block out.

## Removed

- `src/lib/agents/llm-visibility/` (provider-layer model calls, in-memory cache, loose matching).
- `getLlmVisibility`, replaced by `getAiVisibility` and `refreshAiVisibility` in `src/actions/analytics.ts`.

## Docs

- `.claude/rules/analytics.md`: an "AI visibility" section, with the new paths in its frontmatter.
- `docs/guide/index.html`: a section with a screenshot.
- `docs/environment-variables.md`: no new variables (DataForSEO already listed); note the new use.

## Left to the builder

Exact component split, chart component (reuse the analytics sparkline/bars if one exists), the generic-word stop list contents, and the demo seed script (`scripts/seed-ai-visibility-demo.ts <clientAccountId>`, `platform_*` only, refuses `platform_prod`, no provider calls) for UI checks without DataForSEO credentials.
