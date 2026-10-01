# Blog Pipeline: align MagnetOS with the agency's Claude Code skills

**Date:** 2026-10-01 · **Status:** approved; Stage 0 built

> **Change (2026-10-01, after Stage 0): MagnetOS is the tracker, not the SEO sheet.** The Google Sheets writes (§4 Step 8, §5, the sheet rows in §6/§7) are dropped. Approved Tier 1 → queued topics, Tier 2 → `PARKED` topics; the Blogs-tab columns live in the tracker view (Tools → Content → Tracker + project → Blog tab, read-only for CLIENT users). Every "Blogs row" step below means the tracker row, which updates itself from the topic + post.
**Supersedes (for the blog part):** the publish/approval flow in `2026-09-30-blog-social-automation-design.md`.
Social posting is **paused** in this pass (see §9).

## 1. Goal

Make the Blog & Social automation produce blog posts the same way the agency's own Claude
Code agent does today, following these skills exactly:

| Skill | What it owns |
|---|---|
| `kw-weakness-finder` | Phase 1 keyword research: candidates → SERP weakness score → tier + angle → APPROVE → SEO sheet "Blogs" tab → MagnetOS task |
| `keyword-research-local` | Keyword categories, cannibalization rules (home = generic, service pages = specific, informational → blog), "Best [Service] [Location]" AIO tip |
| `blog-pipeline` | Part 1 Draft & Review (write → Drive Doc → sheet → task → tag client → 7-day timer) and Part 2 Publish & Index (gate → template → WordPress → on-page → GSC → sheet → task done) |
| `shorts-titles-captions` | Caption rules (used when social resumes) |
| Sample output (Gideon Electric, Believe Plumbing) | The bar for structure, honesty, notes |

The agent already writes to the sample's bar (previous change: short answer block, tables, FAQ,
real internal links, reviewer notes, buzzword/dash rules). This spec adds the **process**
around it.

The agent describes today's publish as: draft → client's Google Drive Doc + SEO sheet Blog tab +
MagnetOS task → after client approval or a no-objection timeout → the client's **own** WordPress
(via SSH/WP-CLI, or REST with the client's app password). MagnetOS reproduces that with REST only.

## 2. Decisions (from chat)

1. **Follow the skills exactly**: keyword list needs APPROVE; Drive Doc draft; SEO sheet "Blogs"
   row; MagnetOS task; client is tagged for approval; publish on approval or after 7 days of
   silence; an open change request blocks publish. A **team review** sits before the client is tagged.
2. **Publishing**: WordPress **REST** with the client's own site + app password (no SSH keys in
   MagnetOS). A small **must-use plugin** per site gives REST the same reach WP-CLI has (§7).
3. **Indexing**: IndexNow (automatic) + a "Request indexing in GSC" subtask (Google's Indexing
   API officially covers job postings only).
4. **Where the skills disagree, these win:**
   - Sheet tab: **"Blogs"** (kw-weakness-finder, "updated 2026-07-19, per Bryce": the unified tab;
     blog-pipeline's "Blog" tab is the retired name). blog-pipeline's extra fields map onto it (§5).
   - Length: **800–2,200 words** (blog-pipeline says 700–1,200; both reviewed samples are 1,679–1,973).
   - Meta description: **140–160 characters** (blog-pipeline 150–160; samples 140–154).
5. **Sheets + Drive go direct to Google APIs** with MagnetOS's existing Google OAuth client
   (same reasoning as REST over SSH: one integration we own). The n8n webhooks the agent uses are
   not called. Requires the refresh token to carry the full `drive` scope (it already lists client
   folders for Photo Optimization) plus `spreadsheets` if Sheets rejects the drive scope (§10).

## 3. Lifecycle

```
             ┌──────────── Stage 0: keyword research (kw-weakness-finder) ────────────┐
 cadence due │ no approved topic → agent: candidates → blog_research_submit            │
 or button   │   MagnetOS scores (DataForSEO SERP + mcpscraper PAA/AIO) → table        │
             │   → Discord + Tools → Content "Keywords" → APPROVE / REJECT              │
             │   APPROVE → Blogs rows (Idea — Tier 1/2) + Tier 1 → topic queue + task Done │
             └──────────────────────────────────────────────────────────────────────────┘
             ┌──────────── Part 1: Draft & Review (blog-pipeline) ─────────────────────┐
 cadence due │ approved topic → agent writes → blog_submit                              │
 or button   │   MagnetOS: validate → BlogPost (TEAM_REVIEW) → Drive Doc in             │
             │   "Blog Drafts" → Blogs row "Draft - Awaiting Approval" + Doc link       │
             │   → task on the SEO board (in review, due +7d) → Discord Part 1 summary  │
             │ Team reviews (panel, or edits the Doc) → "Send to client"               │
             │   → email with Doc link + Approve / Request changes (no login)           │
             │   → CLIENT_REVIEW, 7-day timer starts                                    │
             └──────────────────────────────────────────────────────────────────────────┘
             ┌──────────── Part 2: Publish & Index (blog-pipeline) ────────────────────┐
 approved,   │ gate → re-import the Doc → template → WordPress REST (publish)           │
 or 7 days   │   → SEO title/meta, schema, alt text → verify 200 → reciprocal links     │
 of silence  │   → IndexNow → Blogs row Published → task Done (+ GSC subtask)           │
             │   → Discord Part 2 summary                                               │
             └──────────────────────────────────────────────────────────────────────────┘
```

Status (`BlogPostStatus`, additive): `TEAM_REVIEW` (new; replaces `PENDING_APPROVAL` for new rows,
old rows keep theirs), `CLIENT_REVIEW` (new), `CHANGES_REQUESTED` (new), `PUBLISHING`,
`PUBLISHED`, `FAILED`, `REJECTED`. `PARTIAL` stays for old social rows.

## 4. Stage 0: keyword research (kw-weakness-finder)

### When it runs
- **Cadence run**, client due:
  - approved Tier 1 topic in the queue → Part 1 (write);
  - research awaiting approval → `blocked: "AWAITING_KEYWORD_APPROVAL"` (period not consumed;
    Discord reminder at most once per 3 days);
  - otherwise → research (period not consumed; the next cadence run writes once approved).
- **Tools → Content → "Research keywords"** (per client, optional seed topic) → manual run in
  research mode (same `manualRequestedAt` mechanism, plus `manualMode: "RESEARCH" | "WRITE"`).
- A topic the team typed into the queue skips research (it's already chosen).

### Step 1, client context (blog_run_context, `mode: "RESEARCH"`)
niche (services), location (first service area), `locationCode` (DataForSEO; §4 below), seed topic
(button input, else none), competitors (none stored; optional), `publishedContent` (site posts +
our BlogPosts + already-researched keywords), `avoidTopics` (from the client's AI Context, which
every Automations run already receives), GSC striking-distance queries (existing
`fetchStrikingQueries`) as a hint.

### Step 2, candidates (agent)
10–15 long-tail candidates per the skill: question ("how much does X cost in [city]"), problem-aware
("X not working [city]"), comparison ("best X in [city]", "X vs Y"), hyper-local (suburb +
service), plus the `keyword-research-local` categories (cost, repair vs replace, emergency,
seasonal, FAQ). Avoid head terms, published topics, avoid-topics, and keywords a **service page**
already owns (cannibalization: informational → blog, commercial → the service page).

### Steps 3–5, scoring (MagnetOS, deterministic: `src/lib/blog/research/score.ts`)
Tool `blog_research_submit({ clientAccountId, seedTopic?, candidates: string[10..15], notes? })`:

- **SERP**: DataForSEO `/v3/serp/google/organic/live/advanced`, `{ keyword, location_code,
  language_code: "en", depth: 10 }` (skill: `fetch_serp_data` depth 10). Generalize
  `rank-tracker.ts`'s `fetchSerp` into `src/lib/dataforseo/serp.ts` taking a location code. No
  results → keyword marked `skipped: "no SERP results"` (skill note).
- **Supplement**: mcpscraper (`MCP_SCRAPER_KEY`) for People Also Ask (`result.flat[]`),
  `aiOverview.detected` + `citations[]`, `localPack[]`. Extend the provider to return these
  extras. Optional: missing key or error → fields null, score unaffected.
- **Rubric** (per top-10 result; composite = sum, capped at 100):

  | Signal | Domains / rule | Points |
  |---|---|---|
  | Forum | reddit.com, quora.com, stackexchange.com (+ subdomains), answers.yahoo.com | +20 |
  | Social | facebook.com, twitter.com, x.com, instagram.com, pinterest.com, linkedin.com, yelp.com | +15 |
  | Directory / aggregator | yellowpages.com, angi.com, thumbtack.com, homeadvisor.com, bbb.org (yelp counted as social, once) | +10 |
  | Weak title | title lacks the keyword or a close variant (all significant words, plural-insensitive) | +10 |
  | Non-authoritative | not forum/social/directory and not on the national-brand / major-publication list (`AUTHORITY_DOMAINS`: wikipedia, youtube, homedepot, lowes, forbes, nerdwallet, thisoldhouse, bobvila, angi, cnet, consumerreports, `.gov`, `.edu`, …) | +5 |

  A result gets at most one of forum/social/directory. The skill lists yelp under both social and
  directory; it is counted once, as social.
- **Tier**: 60–100 Tier 1 (blog post) · 30–59 Tier 2 (entity stack) · 0–29 Skip.
- **Angle** (from the keyword): cost/price/how much → `cost guide`; how to/how do/fix/diy →
  `how-to`; best/vs/versus/compare → `comparison`; not working/broken/leak/won't/keeps/signs/why
  → `problem-solution`; else `local service`. Skip rows get no angle (`—`).
- **Current rank**: GSC average position for that exact query over 90 days (magnet DB), else blank
  (skill: rank tracker if tracked; GSC is the tracked source MagnetOS has).
- **Working title** per keyword (skill Step 8: "write it like a real headline"): the agent supplies
  `candidates` as `{ keyword, workingTitle }`.

Stored as `BlogKeywordResearch` (status `PENDING_APPROVAL`) with one JSON row per keyword:
`{ keyword, workingTitle, score, signals: {forum, social, directory, weakTitle, nonAuth}, angle,
tier, currentRank, paa[], aiOverview: {detected, citations[]}|null, skipped? }`.

### Step 6, output
The table in the skill's format, then: Tier 1 count, **top 3** to publish first (highest score),
and **patterns** (deterministic: "forums in the top 10 for 6 of 12", "AI Overview on 4 of 12",
"directories dominate cost queries"). Returned to the agent (it ends the run with
`RESEARCH: <n> Tier 1 keywords awaiting approval`), posted to Discord (`blog-syndication`),
shown in Tools → Content.

### Step 7, approval
Tools → Content → **Keywords** tab: research runs per client; a pending run shows the table with a
checkbox per Tier 1/Tier 2 row (all checked by default). **Approve** (the checked rows) /
**Reject** (note; the next run re-researches with the note as guidance). The Discord post says
"Approve in MagnetOS: <link>"; Discord replies can't be read by a webhook, so approval happens in
MagnetOS. Nothing is written to the sheet before approval.

### Step 8, on APPROVE
- **Sheet**: the client's main SEO sheet (§5) → "Blogs" tab. If missing, create it with the
  skill's 3-step sequence (addSheet with a fixed sheetId → title row + blank + header → format:
  dark blue `rgb(0.043, 0.325, 0.580)` title/header with white bold text, freeze through row 3,
  the skill's column widths, wrap + top-align). Then append one row per approved keyword below
  the last row with data, never touching existing rows:
  `Title / Topic` = workingTitle · `Target Keyword` · `Content Angle` · `SERP Score` ·
  `Current Rank` · `Status` = `Idea — Tier 1` / `Idea — Tier 2 (Entity Stack)` · `Live URL`,
  `Published Date`, `Word Count` blank · `Notes` = why it's good + `forum:2 social:1 dir:1`.
  The row number is stored on the topic for later updates.
- **Queue**: each approved Tier 1 row → `BlogTopic` (source `RESEARCH`, keyword, workingTitle as
  topic, angle, score, currentRank, paa, sheetRow). Tier 2 rows go to the sheet only.
- Discord: "Added N keywords to the <client> SEO sheet: <sheet link>".

### Step 9, record the work
A MagnetOS task "Keyword research: <client> (<date>)" on the SEO board (§6), description with the
summary + sheet link, moved to Done.

## 5. Client assets (settings)

`BlogAutomationConfig` gains (all nullable, additive):
- `seoSheetId`: the client's **main** SEO sheet. **Find** button: search Drive for
  `title contains '<brand>' and mimeType = 'application/vnd.google-apps.spreadsheet'` and prefer the
  file inside a folder named "SEO" whose title is closest to the bare brand name (reject titles with
  "On-Page SEO", "Citations", "Report"; skill Step 8). The team confirms the pick. Never write to
  any other sheet.
- `draftsFolderId`: cache of `<client Drive folder>/Blog Drafts` (find-or-create on first use).
  Client folder = `Project.googleDriveFolderId` (skill: the client's root folder under shared drive
  `0ADBm_VMQM46-Uk9PVA`). Drive calls use `supportsAllDrives: true`.
- `locationCode`: DataForSEO location for the first service area, resolved once via
  `/v3/serp/google/locations` (city + state match); default 2840 (US) with a note.
- `indexNowKey`: generated on first publish (§7).
- `reviewEmails`: optional override for who gets the approval email (default: client
  `contactEmail` + `ccEmails`).

Blog settings sheet shows each with its status ("Not found", "Linked: <name>"), plus the SEO
bridge check (§7).

Sheet column mapping across stages (row found by `BlogTopic.sheetRow`, else matched by Target
Keyword, else appended):

| Stage | Status | Other columns |
|---|---|---|
| Approved keyword | `Idea — Tier 1` / `Idea — Tier 2 (Entity Stack)` | Title, Keyword, Angle, Score, Rank, Notes |
| Part 1 draft | `Draft - Awaiting Approval` | Notes += `Draft: <Doc link>` (blog-pipeline's Draft Doc Link) |
| Changes requested | `Changes Requested` | Notes += client's note |
| Part 2 published | `Published` | Live URL, Published Date, Word Count, Notes += `GSC submitted <date>` |

## 6. Part 1: Draft & Review

1. **Inputs**: context as today plus the topic's research (angle, PAA, AIO citations, score, rank).
   No seoSheetId or no Drive folder → still writes, those steps are skipped and reported (skill:
   "complete every step that is available, report which step is blocked").
2. **Keyword**: next approved Tier 1 topic (or a team-typed topic).
3. **Write**: the existing writer, now told the angle, and to use the PAA questions for the FAQ and
   to aim the short answer at the AI Overview when one is present. `blog_submit` also takes
   `reciprocalLinks: [{ postUrl, phrase }]` (1–2 existing related posts and an exact phrase in each
   to turn into a link to the new post; skill Part 2 Step 3).
4. **Drive Doc**: `[YYYY-MM-DD] [Title] - DRAFT` in `Blog Drafts`, uploaded as HTML with
   conversion to a Google Doc (`mimeType: application/vnd.google-apps.document`), so headings,
   lists, tables and links survive. The doc starts with an "SEO block" (title, meta, slug, keyword,
   angle, score) and the reviewer notes, then a divider, then the article, mirroring the sample
   files. Share: the review emails get **commenter** access (no Google notification email).
5. **Sheet**: row → `Draft - Awaiting Approval` + Doc link.
6. **Task**: find or create "Blog: <title>" on the client's **SEO board**, description with the Doc
   link, a column whose name contains "review" if one exists (else the first column), due +7 days.
   SEO board = the project's subproject named like "SEO" (case-insensitive contains); none →
   the "Blog & Content" subproject is created (`createSubproject`, default columns).
7. **Team review** (`TEAM_REVIEW`): panel as today. Body edits happen **in the Doc**; "Pull from
   Doc" re-imports (export `text/html` → strip the SEO block above the divider → sanitize →
   re-validate; problems are shown, not blocking). **Rewrite** (reject with note) re-runs the agent.
8. **Tag the client: "Send to client"** → React Email `blog-review-request` to the review emails:
   one-line summary, Doc link, **Approve** and **Request changes** buttons → public page
   `/blog-review/[token]` (outside `(dashboard)`, so no login; token = random 32 bytes, unique,
   stored hashed; expires 30 days). The page shows the title, meta and the rendered article, plus
   the two actions (change request requires a note). → `CLIENT_REVIEW`, `sentToClientAt`, task due
   = +7 days, Discord.
9. **Client actions**:
   - Approve → `clientDecision=APPROVED` → Part 2 now.
   - Request changes → `CHANGES_REQUESTED` + note on the post, a comment on the task, sheet
     `Changes Requested`, Discord. The team edits the Doc and **Resend** (new token, timer restarts)
     or Rewrites. Never auto-published while changes are requested (hard rule).
   - Team **Mark client approved** (approval came by phone/WhatsApp) → Part 2, audited.
10. **7-day timer**: daily cron 9 AM PHT: `CLIENT_REVIEW` posts with `sentToClientAt ≤ now - 7d`
    and no decision → Part 2 with `approvedBy: "timeout"`.
11. Discord Part 1 summary (blog-pipeline Output): keyword (+ how chosen), working title, Doc link,
    sheet row, task, client tagged, timer armed, next action.

## 7. Part 2: Publish & Index

1. **Gate**: `clientDecision=APPROVED`, or `CLIENT_REVIEW` past 7 days; never `CHANGES_REQUESTED`.
   Atomic claim (`updateMany` status → `PUBLISHING`).
2. **Apply approved edits**: re-import the Doc (as 6.7). If the import fails validation hard
   (e.g. under 300 words), stop with `FAILED` + Discord instead of publishing a broken post.
3. **Template**: `renderForWordPress(html, meta)` in `src/lib/blog/template.ts`. Until the
   `wp-blog-template` skill is provided it returns the clean HTML unchanged; the skill's layout
   (hero, TOC, numbered sections, lead-bolded answers, callouts, CTA) and its stylesheet are a
   follow-up that only changes this function.
4. **WordPress REST** (`wpCreatePost`, status `publish`): title, slug, body, category, featured
   image (JPEG, alt text = keyword + city), excerpt = meta. Capture `link`.
5. **On-page** (needs the SEO bridge plugin; without it, done where REST allows and the rest is
   listed as a warning + subtask):
   - SEO title, meta description, focus keyword: Yoast `_yoast_wpseo_title|metadesc|focuskw` or
     RankMath `rank_math_title|description|focus_keyword` (detected, as today).
   - Schema: `FAQPage` built from the FAQ `<h3>`/answer pairs + `Article` (headline, description,
     image, datePublished, author/publisher = client name, url), stored in post meta `_mm_schema`.
   - Open Graph: Yoast/RankMath generate it from the above.
   - Verify the live URL returns 200 (retry 3× over 30 s; LiteSpeed cache can lag).
   - Reciprocal links: for each proposal, read the existing post (`context=edit`), wrap the
     first exact occurrence of the phrase that is not already inside an `<a>`, and update it. Phrase
     not found → subtask "Add a link from <post> to this post".
6. **Indexing**: IndexNow `POST https://api.indexnow.org/indexnow` `{ host, key, keyLocation,
   urlList: [url] }` (key served by the bridge plugin). Subtask **"Request indexing in GSC"** with
   the URL Inspection link
   `https://search.google.com/search-console/inspect?resource_id=<sc-domain or site url>&id=<url>`.
7. **Sheet**: `Published`, Live URL, Published Date, Word Count, `GSC submitted <date>` (IndexNow).
8. **Task**: description += live URL; moved to the Done column (skill Step 6). The unchecked GSC
   subtask stays visible on the done card.
9. Discord Part 2 summary: live URL, optimizations applied (and which were skipped), indexing,
   sheet + task updated, next action.

### SEO bridge (must-use plugin)
`docs/wordpress/magnetos-seo-bridge.php`, installed once per site into
`wp-content/mu-plugins/` (runbook: `docs/wordpress/seo-bridge-runbook.md`; Hostinger via SSH/SFTP
by the team, never by MagnetOS). It:
- registers the Yoast + RankMath meta keys and `_mm_schema` for REST (`show_in_rest`,
  `auth_callback` = `current_user_can('edit_post', $id)`);
- prints `_mm_schema` as `<script type="application/ld+json">` in `wp_head` on single posts;
- registers the `mm_indexnow_key` setting for REST (`/wp/v2/settings`) and serves `/<key>.txt`;
- exposes `GET /wp-json/magnetos/v1/status` → `{ version }` so Blog settings → Test connection can
  report "SEO bridge installed (v1)" or "not installed".

## 8. Data model (additive migrations only)

- `BlogPostStatus` += `TEAM_REVIEW`, `CLIENT_REVIEW`, `CHANGES_REQUESTED`.
- `BlogTopicSource` += `RESEARCH`.
- `BlogTopic` += `angle String?`, `serpScore Int?`, `currentRank Float?`, `paa Json?`,
  `aiOverview Json?`, `researchId String?`, `sheetRow Int?`.
- New `BlogKeywordResearch`: `id, clientAccountId, status (PENDING_APPROVAL|APPROVED|REJECTED),
  seedTopic?, locationCode, rows Json, summary Json, notes?, rejectNote?, decidedById?, decidedAt?,
  sheetLoggedAt?, taskId?, createdAt`.
- `BlogAutomationConfig` += `seoSheetId?`, `draftsFolderId?`, `locationCode Int?`,
  `indexNowKey?`, `reviewEmails String[]`, `manualMode String?`, `researchRemindedAt?`.
- `BlogPost` += `angle?`, `serpScore?`, `wordCount Int?`, `docFileId?`, `docUrl?`, `taskId?`,
  `sheetRow Int?`, `reviewTokenHash String? @unique`, `reviewTokenExpiresAt?`, `sentToClientAt?`,
  `clientDecision String?`, `clientDecisionAt?`, `clientFeedback String?`, `approvedVia String?`
  ("client" | "team" | "timeout"), `reciprocalLinks Json?`, `indexNowAt?`, `steps Json?`
  (per-step result log for Part 1 and Part 2: ok / skipped + reason, shown in the panel).

## 9. Social: paused

`blog_run_context` returns `channels: []` (constant `SOCIAL_ENABLED = false`); the agent writes no
social text; the Social tab only renders for posts that already have `SocialPost` rows. All social
code stays for when it resumes (captions per `shorts-titles-captions`).

## 10. Risks and open items

- **Google scopes**: Sheets API + Drive search + Doc conversion need the refresh token to have
  `drive` (and possibly `spreadsheets`). Verified at build time with a one-off script; if missing,
  the token is re-minted with the extra scopes (admin step, documented).
- **Files not provided yet**: `wp-blog-template` (Part 2 layout, isolated in `template.ts`),
  `content-generator` (writer already follows blog-pipeline Step 3 + samples),
  `client-task-completion` (task shape above is a stand-in), `discord-output` (summaries use the
  existing embed style). Each is a contained follow-up.
- **DataForSEO cost**: 10–15 live SERP calls per research run (one run per client per approval
  cycle). mcpscraper ~0.1 credit per keyword.
- **Reciprocal links edit live client posts**: exact-phrase wrap only, one link per post, logged
  in `steps`; anything else becomes a manual subtask.
- **Single Railway replica**: the 7-day cron and claims follow the existing scheduler caveat.

## 11. Testing

Unit (Jest): scoring rubric + tiers + angle + weak-title matching + pattern summary; DataForSEO
location resolution; sheet row builders + header creation requests; Doc HTML import (strip SEO
block, sanitize); FAQ/Article schema builder; reciprocal-link wrap (not inside `<a>`, first
occurrence only); gate logic (approve / timeout / changes requested); review token hash + expiry;
context modes (RESEARCH / WRITE / AWAITING_KEYWORD_APPROVAL / NOT_DUE).
Manual pilot: one client end to end on a site with the bridge installed, both light and dark UI.

## 12. Build order

1. Stage 0: keyword research (scoring, research tool + modes, Keywords tab, approval, sheet, task).
2. Part 1: Drive Doc, sheet row, SEO-board task, Send to client, public review page, 7-day cron.
3. Part 2: gate, Doc re-import, publish + on-page + bridge plugin, reciprocal links, IndexNow,
   sheet/task close-out, Discord summaries.
