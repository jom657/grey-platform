# SEO Autopilot v1 — Recommended Fixes (design)

Date: 2026-10-27. Status: draft for review (all open questions answered).

## Why

MagnetOS already *creates* SEO work (blog posts, GBP posts, photos, review replies) and *reports* on it (Analytics: striking distance, CTR outliers, keyword movement, cannibalization). Nothing finds and fixes problems on a client's **existing pages**. For local-service sites, that's where most of the easy gains are: weak titles on pages already ranking in the top 10, missing LocalBusiness schema, service pages that are slowly losing traffic.

With 10–15 active clients the bottleneck is spotting the problems, not making the fix. Autopilot makes spotting automatic and gets every fix ready to apply, so applying it is copy, paste, click.

The market reference is Search Atlas OTTO (auto-deploys on-page fixes). Its main complaint is unchecked changes breaking sites. We go the other way: **v1 never writes to a client's site.** We prove that the detection and the drafted fixes are good, measure what works, and only then build one-click apply (v2).

## Goals (v1)

- Find three kinds of fixes per client, automatically every week and on demand:
  1. **Title / meta rewrite** for pages with under-clicked rankings (CTR outliers).
  2. **Schema** for key pages missing (or with broken) structured data.
  3. **Decay refresh** for pages losing traffic.
- Deliver each fix fully prepared: exact text / code, copy and download buttons, step-by-step "how to apply" instructions matched to the site's SEO plugin.
- Team member marks it Done or Skips it (with a reason). Skip reasons feed back into future drafts for that client.
- Check Done fixes are actually live, then measure them 28 days later (before vs. after) to build evidence for v2.

## Non-goals (v1)

- No writes to WordPress or any client site. No WordPress plugin.
- No internal-linking, redirect or cannibalization fixes (v2+).
- No client-facing view. Clients never see this page.
- No project-board tasks. Fixes live only in Tools.
- No Discord notifications (can be added later).

## Anti-goals (a failure even if it technically works)

- Burying the team: hundreds of fixes in the queue on day one.
- Generic fixes ("Best Plumber | Plumbing Services") that ignore the client's real services, city and voice.
- Drafting schema that claims things the client doesn't have (fake reviews/ratings, wrong hours, services they don't offer).
- Rewriting a page that's actually de-indexed or broken (that's a technical problem, not decay).
- Coupling with other automations (Blog, Photos): Autopilot has its own state and is gated on its own.

## Users and roles

- **ADMIN / MANAGER / MEMBER:** view fixes, Scan now, Mark done, Skip, Regenerate, download.
- **ADMIN / MANAGER only:** per-client cap, enroll / un-enroll clients. The weekly schedule lives on the Automations page like other automations.
- **CLIENT:** no access (`rejectIfClient`).

## How it works

### 1. Scan (detection: plain code in MagnetOS, no LLM)

Runs **weekly** (decided: Monday night PHT, as a new automation on the Automations page with key `seo-autopilot`) for every enrolled client, plus **Scan now** at any time per client.

Enrollment: **every active client with GSC data is on by default** (decided); admins can switch individual clients off. "Active" follows the existing rule: magnet-active clients only (`client_status`), never `ClientAccount.status` alone.

*My call (scheduling):* Autopilot keeps its **own enrollment** (`SeoFixConfig.enabled`, default on) rather than `AutomationClient` rows, because the shared fan-out is opt-in per client and skips clients without AI Context. The Automations page still holds the skill, schedule and run history (key `seo-autopilot`), but its fan-out reads `SeoFixConfig` (gate this per automation, never in the shared path for others). Clients with an empty Brain **are still scanned and drafted** from the services list + GSC + live page; the fix shows a "Thin client context" note. Clients with no services list block drafting with the same `NO_SERVICES_BLOCK` / Find with AI flow Photos uses.

Data: GSC rows in the magnet DB (`google_search_console`: `id_client`, `date`, `query`, `page`, `clicks`, `impressions`, `ctr`, `position`), read-only via `magnetQuery`. Live pages are fetched over HTTP (the client's public site) to read the current title, meta description and JSON-LD.

*My call (unreadable pages):* client sites sometimes serve a bot check to our server (seen in the video editor work). Order: direct fetch with a browser user agent, rejecting bot-check pages (reuse `looksBlocked` from `src/lib/video-editor/reference.ts`); then, when the client has Blog WordPress credentials and the host matches, WordPress REST (`yoast_head_json` / rendered head for title, meta and JSON-LD). Jina is **not** used for detection (it returns text, not the `<head>`). If the page still can't be read, **no fix is created** for it; the client's row shows "N pages couldn't be read" so nobody gets a false "missing schema" or "check indexing".

**Title / meta (CTR outliers):** page × query pairs in the last 28 days with position ≤ 10 and CTR well under the expected-CTR-by-position curve. Reuse `expectedCtrForPosition` and the outlier ratio from `src/lib/magnet/detailed-queries.ts` (extract to a shared helper, don't duplicate). Group by page; rank pages by summed click upside (`impressions × (expected − actual CTR)`).

**Schema:** check the homepage, service pages and location pages (*builder's call how to identify these*: e.g. URLs that match the client's services list / cities, plus the homepage) for JSON-LD. Flag missing LocalBusiness on the homepage/contact, missing Service on service pages, and invalid JSON-LD anywhere. No standalone FAQ fixes (rich result retired 2026-05-07; see "Reused skills").

**Decay:** pages whose clicks over the last 3 months are down ≥ 20% vs. the same 3 months a year earlier, above a minimum-traffic floor (builder sets a sensible floor, e.g. ≥ 50 clicks in the prior period, as a module constant). *My call:* if a client has under 15 months of GSC data, compare to the previous 3 months instead and label the fix "no year-ago data". Before drafting, fetch the page: if it returns non-200, a `noindex`, or a canonical pointing elsewhere, create a **"Check indexing"** fix (instructions only, no rewrite) instead of a refresh.

**Cap:** each scan adds at most **N new fixes per client** (default **5**, admin-editable per client), the top N by expected gain across all three types. Skip anything already open, done or skipped. **Open limit (decided):** the weekly scan skips a client entirely while it has **10 or more open fixes** (the client's row shows "Paused: 10 open"); **Scan now still adds** up to the cap regardless. **Cooldown:** a page gets no new fix *of the same type* for 60 days after one is marked Done (so the 28-day result isn't muddied). A Skipped fix is not re-suggested for the same page and type unless the page's data changes meaningfully (*builder's call* on "meaningfully"; simplest: 90-day suppression).

Expected gain for schema has no click number; *my call:* rank schema fixes by the page's impressions and show "rich result eligible" instead of a click estimate.

**Scan now:** button per client (By client view and the fix panel header), any team role. User can tick which fix types to scan (all ticked by default). Adds up to the client's cap of new fixes; does not consume or replace the weekly scan. Runs in the background (same fire-and-forget pattern as `startAutomationForClient`); one scan per client at a time; the page polls and shows "Scanning…".

### 2. Draft (Claude on the sidecar)

Detection hands each candidate to Claude via the existing Automations + sidecar pattern (like Photos/Blog: MagnetOS does the data work, the agent only writes, via MCP tools). *My call on shape:* `seo_fix_run_context` (the client's Brain context, services list, the candidates with their data and current page content, recent skip reasons) and `seo_fix_submit` (drafts per candidate). MagnetOS validates every submission before it shows in the queue; invalid drafts get one retry, then the candidate is dropped from this scan.

Grounding: Client Brain (via `buildClientContext`), the client's **"Services we perform"** list (`src/lib/clients/service-list.ts`, never `ClientAccount.services`), city/service area, recent skip reasons for that client.

**Title / meta draft:** 1 recommended + 1 alternative. Validation: title ≤ 60 chars, meta 120–160 chars, contains the page's main query (or a close form), no em/en dashes, no banned buzzwords (reuse the blog's lists where they fit), US spelling.

**Schema draft:** full JSON-LD. LocalBusiness from the Brain's name, address, phone, hours, service area; Service per service page; FAQ only from Q&A already on the page. **Never** invent `aggregateRating` / `review`. Validation: parses as JSON, required properties present for the type, and values match the Brain (e.g. phone).

*My call (schema facts):* name, phone, address and service area come from `ClientAccount` + Brain. `openingHours` is included **only** when the hours are stated explicitly in the Brain or on the page; otherwise it's left out and the panel says "Add opening hours if you want them in the schema." Multi-location: one LocalBusiness per location page when the Brain lists separate addresses; otherwise a single LocalBusiness on the homepage with `areaServed` from the service area. Anything the agent can't source is left out, never guessed.

**Decay refresh draft:** why it probably dropped (lost queries, position changes, competing pages on the same site if obvious), a change list, and the rewritten sections. Same writing rules as the blog (`validate.ts` text rules where they apply). Downloadable as Word / Markdown / HTML by reusing `src/lib/blog/export.ts`.

**Regenerate:** on any open fix, with an optional note ("mention 24/7 service"); replaces the draft and keeps the old one in history.

*My call (run lifecycle):* a scan = detection + **one sidecar draft run for that client** covering all its new candidates, so "Scanning…" lasts until drafts are stored (minutes) and fixes appear only fully drafted. Regenerate is a small one-off `runSidecarPrompt` for that one fix (background, the panel shows "Regenerating…"; one at a time per fix). A shared daily cap on Autopilot sidecar runs (scans + regenerates, default 40 per PHT day, admin-editable) protects Max capacity for the other automations, following `src/lib/video-editor/limits.ts`.

### 3. Tools → SEO Fixes (the page)

New page `/tools/seo-fixes` in the Tools sidebar for every team role. Follows `docs/ui-patterns.md` and the light/dark rules.

- **Header strip:** open count, done this month, estimated monthly click gain of open fixes.
- **View switch: Queue / By client** (decided; remembered per user in localStorage with try/catch; default Queue).
  - **Queue:** every open fix across clients, biggest expected gain first. Filters: client (remembered), type, status (Open / Done / Skipped / Check indexing).
  - **By client:** one row per enrolled client: open, done (28d), est. gain, last scan, Scan now, settings gear (cap + enrollment, admin/manager). Click to see that client's fixes.
- **Fix panel** (same in both views; mockup shown in brainstorming): the reason in plain words with the numbers, Now vs. New side by side with copy buttons and character counts, "How to apply" steps for the detected SEO plugin (Yoast / RankMath / none, reusing `wpDetectSeoPlugin` when WordPress creds exist, else detect from page HTML), Rich Results Test link for schema, downloads for refreshes, and the actions **Mark done / Skip… / Regenerate**.

### 4. Done, verify, measure

- **Mark done:** stores who and when. MagnetOS then fetches the live page and checks the change is there (title / meta text, or the JSON-LD type present). Shows "Live ✓" or "Not found on page yet" (re-checked daily for 7 days, then left as is). Refreshes are checked only for "page changed since the draft" (*my call:* content hash differs).
- **Skip:** requires a reason: Wrong service · Client said no · Already handled · Bad suggestion · Other (free text). Recent reasons go into that client's next draft context.
- **Results:** 28 days after Done, record clicks, CTR, impressions and position for the page (and the target query for title/meta) vs. the 28 days before Done. Shown on the fix and on a **Results** tab summarizing by fix type (count, median CTR change, total click change). This is the evidence for whether v2 auto-apply is worth it.

## Data (outline; builder finalizes)

- `SeoFixConfig` per client: enabled, cap (default 5), lastScanAt.
- `SeoFix`: client, type (TITLE_META / SCHEMA / REFRESH / CHECK_INDEXING), page URL, status (OPEN / DONE / SKIPPED), evidence (the GSC numbers behind it, JSON), current values, draft(s) + history, expected gain, skip reason, doneBy/doneAt, liveCheck state, baseline + result metrics, created by scan id.
- A new migration. Write `migration.sql` with the Write tool on a new file (never PowerShell `Set-Content`: BOM breaks the shared DB).

## Constraints

- Magnet DB is read-only here (`magnetQuery` only).
- The page ↔ client link: GSC is keyed by magnet client id; Autopilot is keyed by `ClientAccount`. Resolve through the existing project/client mapping (`Project.magnetClientId` / client sync). Clients with no magnet link or no GSC rows are shown as "No GSC data" and skipped.
- Sidecar runs bill to the Max subscription and share capacity with other automations. Keep drafts batched per client per scan (one run per client, not per fix).
- Single Railway instance (scheduler caveat, same as other automations).
- Automations stay independent: no shared state with Blog or Photos.

## Reused skills (adapt, don't write from scratch)

Checked 2026-10-27. None of these do what MagnetOS does (cross-client GSC detection, a queue, verify, measure), so **MagnetOS code stays as designed**. They replace the hand-written *writing rules* of the sidecar skill. Vendor the relevant SKILL.md + reference files into a new `seo-autopilot` skill in the `claude-sidecar` repo (`.claude/skills/seo-autopilot/`), keeping each license file and an attribution note, trimmed to our three fix types and our MCP tools (no browsing, scripts or publishing of their own).

| Fix type | Source | License | What we take |
|---|---|---|---|
| Title / meta | `aaron-he-zhu/aaron-marketing-skills` → `seo-geo/implement/serp-markup-builder` (`meta` mode) | Apache-2.0 (keep LICENSE + NOTICE) | Title formulas, keyword placement, CTR tactics, intent-alignment check (`meta-tag-formulas.md`, `ctr-and-social-reference.md`). We output 1 + 1 alternative, not 3. |
| Schema | `AgriciDaniel/claude-seo` → `skills/seo-schema` (+ `schema/templates.json`) and `coreyhaines31/marketingskills` → `skills/schema` | MIT | LocalBusiness / Service templates, required-property lists, deprecated-type list, "only truthful data, no fake reviews" rules. |
| Decay refresh | `aaron-marketing-skills` → `seo-geo/implement/content-writer` (refresh mode: `content-decay-signals.md`, `refresh-templates.md`) | Apache-2.0 | Decay diagnosis, update plan, `Changes Made` table, the date rule (> 50% new → update published date; 20–50% → last-updated; < 20% → keep), "> 50% stale → recommend rewrite instead". |

**Spec changes from this check:**
- **FAQ schema:** Google retired FAQ rich results on 2026-05-07. FAQ JSON-LD is no longer suggested as its own fix; it may only ride along inside a page's schema when the page already has Q&A, labelled "no rich result". HowTo and other deprecated types are never suggested (the claude-seo deprecated list becomes a MagnetOS validation rule).
- **Refresh fixes** include the date recommendation and, when over half the page is stale, a "rewrite as new page" note instead of a section rewrite.
- **Schema detection** reads the server HTML; the claude-serp-markup note that client-side-injected JSON-LD can be missed applies, so a "missing schema" fix says "if your SEO plugin adds schema, check the Rich Results Test first".

## Left to the builder

- Exact thresholds (outlier ratio reuse, decay floor, minimum impressions) as named module constants.
- How service/location pages are identified for schema.
- MCP tool names and payload shapes, prompt wording, seed script for the skill + automation (seeded disabled, like the others).
- Page component breakdown, empty states, loading states.

## v2 (not in this spec)

MagnetOS SEO Bridge WordPress plugin (authenticated REST endpoints to read/write SEO title + meta for Yoast / RankMath / none, inject JSON-LD, store prior values for one-click undo) → **Approve & apply**, IndexNow ping, internal-link and cannibalization fixes, optional board tasks and Discord digest.
