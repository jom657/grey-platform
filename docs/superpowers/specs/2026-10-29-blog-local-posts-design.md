# Blog parity, phase 1: twice weekly, local posts, two images

**Date:** 2026-10-29 · **Roadmap:** Bryce goal 5 (Fooch Brain parity, phase 1 of 4) · **Status:** design, not built

## Why

Fooch Brain ($39 per site per month, https://getmeseo.com/fooch/) gives each client 2 posts a week: one **authority** post on their keywords and one **local brand** post set in a neighborhood they choose, with an embedded Google Map, a Google Business Profile link, and 2 custom images. Our Blog & Social automation already writes the authority post (keyword research, the agency wp-blog-template, approvals, WordPress + GBP publishing). This phase closes the gap on the blog itself. Podcast (phase 2), YouTube upload (phase 3) and social posting (phase 4) are separate projects.

The owner asked for "what is standard and the right way". The research behind the choices below:

- Hyperlocal posts (a neighborhood or town, not just the city) are standard local SEO practice, but only when each post carries real local substance: real jobs, reviews from the area, local conditions.
- Google's spam policies call city-swapped, near-identical location pages "doorway abuse", and mass-produced low-value pages "scaled content abuse", whoever writes them. Those pages get demoted or dropped. **This is the main risk of the feature and the design is built around avoiding it.**
- NAP (name, address, phone) consistency matters across the web (citations), but repeating it inside every post adds little: the site's footer and contact page already carry it. An embedded map helps readers; no tested evidence says it lifts map-pack rankings. So both go in a small standard block, not in the body text.

## Goals

1. A **Twice weekly** cadence (Monday + Thursday).
2. A second post kind, **LOCAL**, that alternates with the existing kind (**AUTHORITY**).
3. Every LOCAL post is grounded in at least two real local facts; MagnetOS refuses one that isn't.
4. LOCAL posts end with an embedded Google Map of the business and a "Find us on Google" link.
5. Every post (both kinds) has a featured image **and** at least one in-body photo or graphic.
6. Twice weekly must not double the sidecar runs spent on clients that aren't due.

## Non-goals

- Podcast, YouTube, social (later phases). `SOCIAL_ENABLED` stays `false`.
- Changing the AUTHORITY post: research, template, approvals and publishing stay as they are.
- Separate location *pages* (service-area landing pages). These are blog posts.
- NAP text in the body, or an address line in the footer (the map shows the address; service-area businesses often hide theirs).

## Anti-goals (failure even if it "works")

- Posts that read the same with only the area name swapped.
- A local post that invents facts, reviews, jobs or landmarks.
- Spending Max-subscription runs on clients that aren't due.
- Coupling to other automations (Photos, GBP Posts): reading their data is fine, changing their state is not.

## Design

### 1. Twice weekly cadence

- Add `TWICE_WEEKLY` to the `BlogCadence` enum (migration; write `migration.sql` with the Write tool on a new file, never PowerShell `Set-Content`: the BOM breaks the shared DB, see project memory).
- `advanceDue` (`src/lib/blog/config.ts`): `TWICE_WEEKLY` → `from + 3 days`, same grace handling as the others. With the 12h grace in `submit.ts` a Monday 18:00 claim lands the next due time before Thursday 18:00, and a Thursday claim before Monday 18:00. The builder confirms the grace direction with a unit test for both hops.
- `updateBlogConfig` accepts `TWICE_WEEKLY`; the Blog settings sheet shows it as "Twice weekly (Mon + Thu)".
- The `blog-social` automation's cron becomes `0 18 * * 1,4` (Monday + Thursday at the same hour and timezone the seed uses today). Update `scripts/seed-blog-social-skill.ts` and give the live row a one-off update (a small script, or the admin edits the schedule in Automations; say which in the PR).

### 2. Only due clients start a run

Today `runAutomation` (`src/lib/automations/scheduler.ts`) starts one sidecar run per enrolled client, and clients that aren't due stop inside the run with `NOT_DUE`. A second weekly run day would double that waste.

- Add a `blog-social` branch, shaped like the existing `SEO_AUTOPILOT_KEY` branch: before the fan-out, drop clients whose `BlogAutomationConfig` is not due (`isDue(nextDueAt)` false and no live `manualRequestedAt`, same rule as `buildBlogContext`). Gate it on the automation key so no other automation changes behavior.
- Skipped clients are not failures. The run summary says "N not due" in one line.
- `blog_run_context` keeps its own `NOT_DUE` check (Run now, races).

### 3. Post kinds

- New enum `BlogPostKind { AUTHORITY LOCAL }`. `BlogPost.kind` (default `AUTHORITY`) and `BlogPost.localArea String?`.
- **Which kind a scheduled run writes:** the opposite of the client's most recent non-rejected, non-manual post's kind (none yet → AUTHORITY). Twice weekly then gives one of each per week; slower cadences alternate. RESEARCH-mode runs are unchanged (they precede an AUTHORITY write).
- **Create post** (Tools → Content): the dialog gets a kind choice, AUTHORITY by default. A typed topic implies AUTHORITY. LOCAL lets the team optionally pick the area.
- `blog_run_context` returns `postKind` and, for LOCAL, a `local` block (below). A LOCAL run is always WRITE mode and doesn't touch the topic queue.
- **Approval (my call):** LOCAL posts **never auto-publish** in this phase, whatever `autoPublish` says; they always land as drafts for the team (invented local facts are the main risk). `approveTopicsFirst` doesn't apply to them: there's no keyword list to approve, and the draft itself is approved. The Blog settings sheet says so next to both toggles.

### 4. Local areas

- New `BlogAutomationConfig.localAreas String[]` (default empty), edited in Blog settings as a list ("Neighborhoods / towns for local posts"). Empty → use the client's `serviceArea` split the same way `buildBlogContext` does today (`areas`). The settings sheet shows that fallback as placeholder text.
- **Area pick** for a LOCAL run: among areas with at least one data fact (below), the one used least recently (never used first; ties → most data facts). "Used" = a non-rejected `BlogPost` with that `localArea`.
- **Data facts** MagnetOS gathers per area (case-insensitive match of the area name):
  - 5-star `GbpReviewRecord` rows whose text mentions the area (already loaded as `reviews` in WRITE mode; keep ids);
  - photos in `blog_run_context.photos` whose folder or filename mentions the area;
  - GSC queries (90 days, from the magnet DB, the same source `topics.ts` uses) that contain the area name, with impressions and position.
- If **no** area has a data fact, the run falls back to an AUTHORITY post (normal queue / research path) and `reviewNotes` gets "Local post skipped: no reviews, photos or search data mention any local area". This keeps the decision deterministic in MagnetOS instead of in the agent.
- **Service pick (my call):** MagnetOS also assigns the service: the client service least used in LOCAL posts for that area (never used first; ties → the service most mentioned in that area's facts, then list order). When every service has been used in that area, it reuses the pair used longest ago and the writer must take a new angle (it sees the earlier posts in `recentLocalPosts`).
- `local` in the context: `{ area, service, facts: { reviews, photos, gscQueries }, recentLocalPosts: [{ area, service, title, url }] }` so the writer can avoid repeating angles.
- **Create post with a hand-picked area (my call):** the dialog lists every area (no lookup when it opens). If the picked area has no data facts, the run still writes it, but the post needs at least 2 `research` facts with sources (the data-fact minimum is waived only for this manual case), and it's a draft like every manual post.

### 5. Writing and validating a LOCAL post

- The writer writes for the assigned service in that area (keyword `"<service> <area>"`, or a GSC query from the facts when one fits better). It uses the same `doc` template as AUTHORITY posts.
- `blog_submit` accepts `localFacts: [{ type: "review" | "photo" | "gsc" | "research", ref?: string, text: string, sourceUrl?: string }]` for LOCAL posts. `validateDoc` adds, for LOCAL only:
  - at least **2** local facts, at least **1** of them a data fact (review / photo / gsc) whose `ref` is in the context's `local.facts` (waived for the manual hand-picked case above); `research` facts need an https `sourceUrl`;
  - the area name appears in the title and in at least one section heading;
  - **new rule (no keyword dedupe exists today):** the keyword, lowercased with spaces collapsed, doesn't exactly match a non-rejected post's keyword for the client, unless this is the reused-pair case above. Exact match only (my call).
- Facts are appended to `BlogPost.reviewNotes` (team-only, never published) so the reviewer can check them.
- The code-owned process prompt in `scripts/seed-blog-social-skill.ts` gets a LOCAL section: use the facts, write what's genuinely specific to the area (housing age, climate, local rules, the jobs in the photos, what reviewers said), never invent landmarks or jobs, never reuse a previous local post's structure with the name swapped. House rules still apply on top. Re-run the seed after changing it.

### 6. Map and "Find us on Google" (LOCAL posts only)

- `placeId` and `mapsUri` come from the Business Information API location `metadata`, by adding `metadata` to the readMask of the existing (already cached) `listLocations` in `src/lib/gbp/api.ts`; the client's locations resolve through `getClientGbpLocations` (`ClientAccount.gbpLocationIds`). No new columns. A client with several linked locations uses the one whose address contains the post's area, else the first.
- New env `GOOGLE_MAPS_EMBED_API_KEY` (Maps Embed API, free; restrict the key to that API since it's visible in page HTML). Embed URL: `https://www.google.com/maps/embed/v1/place?key=…&q=place_id:<placeId>`.
- The template render (`src/lib/blog/template/render.ts`) gets an optional `local` piece on the resolved doc: a lazy-loaded iframe map plus a "Find us on Google" link to `mapsUri`, placed with the CTA block, styled with the client's design palette. MagnetOS renders it, so the writer's HTML allowlist doesn't change.
- No key → link only. No linked GBP location → neither, and the post panel shows a warning ("No Google Business Profile linked: no map"). Never blocks a post.
- After publish, if WordPress stripped the iframe (multisite / users without `unfiltered_html`), set `BlogPost.warning` instead of failing.
- Preview (`DesignedPreview`), client drafts and the HTML download use the same render.

### 7. Two images per post

- `validateDoc` (both kinds): the submission must ask for a featured image (photo or AI prompt) **and** include at least one `media` block that is a photo or graphic. A graphic always satisfies it (MagnetOS draws graphics), so no client is ever blocked by having no photos.
- **Checks the submission, not the result (my call):** the existing rule "image failures never block a post" stays. If the AI featured image or a graphic render fails afterwards, the post is stored with a warning, as today.
- LOCAL posts: the prompt tells the writer to prefer photos from the area's facts.

### 8. UI

- Blog settings sheet: the cadence option, and the local areas list.
- Tools → Content: a Kind column / badge (Authority / Local · <area>) in the results table and the Tracker; a kind filter is optional.
- Create post dialog: the kind choice (+ optional area).
- Client portal (project → Blog): no change beyond showing the post title as today.
- Verify in light and dark mode.

## Constraints

- Shared production DB: migrations are additive (new enum value, new nullable/defaulted columns). Enum value addition must work on the live Postgres.
- Single Railway replica assumption holds (scheduler).
- Automations stay independent: the scheduler change is keyed to `blog-social`.
- Max subscription budget: no extra sidecar runs beyond the posts themselves.

## Tests (Jest, alongside the existing `src/lib/blog/__tests__`)

- `advanceDue` TWICE_WEEKLY both hops with grace.
- Kind alternation (none / after AUTHORITY / after LOCAL / manual posts ignored).
- Area pick (least recently used, ties, empty `localAreas` → serviceArea, no data facts → AUTHORITY fallback).
- Fact matching for reviews, photos, GSC queries.
- `validateDoc` LOCAL rules and the two-image rule for both kinds.
- Scheduler pre-filter: not-due clients skipped only for `blog-social`.
- Render: map + link, link only (no key), nothing (no GBP).

## Docs

Update the Blog & Social section of `CLAUDE.md` (kinds, local areas, twice weekly, map env var) and the env list.

## Left to the builder

- Exact UI layout of the areas list and the kind badge (follow `docs/ui-patterns.md`).
- How the one-off cron update is applied.
- Map styling within the template's palette rules.
