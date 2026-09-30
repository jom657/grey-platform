# Photo Optimization Automation — Design

**Date:** 2026-09-28 · **Goal:** Bryce roadmap #2 (`docs/superpowers/goals/2026-09-27-bryce-roadmap.md`)

## Goal

Every month, for each enrolled client, pick the **best few new** photos the client
dropped in Drive, optimize them (resize, strip EXIF, geotag, SEO rename, alt text,
caption), and publish them to the client's **Google Business Profile** and
**WordPress gallery**, automatically or after team approval (per client).

## Decisions (from the 2026-09-28 conversation)

- Runs through the existing **Automations** module (`/automations/photo-optimization`):
  per-client enrollment, cron, Run now, run history, Discord digest. Per-client
  photo settings are edited there.
- **Tools → GBP** gets a **Photos** view: results only (approve/reject queue,
  published, held, rejected, last run) + a status line, plus the **per-client
  enrollment toggle** (writes the same `AutomationClient` row as the Automations page).
- Approval by default; **per-client auto-publish** switch.
- Websites are mostly WordPress.
- **Option A:** MagnetOS does all file work (Drive, sharp, EXIF, uploads,
  publishing). The sidecar agent only **judges** (vision vetting, scoring, service /
  city choice, alt text, caption) via MagnetOS MCP tools. No Python, no service
  account, no sidecar changes. The skill logic lives in `Skill.promptTemplate`
  (the sidecar ignores skill folders), seeded by a script.
- Independent of the GBP Posts automation (separate model, config, tick). No shared
  state with `postUsedImageFileIds`.

## Architecture

```
Automations tick (cron) ─► runClientOnce ─► sidecar `claude -p` (promptTemplate)
                                                │ MCP
        ┌───────────────────────────────────────┼──────────────────────────┐
        ▼                                       ▼                          ▼
 photo_run_context                      photo_preview (image)        photo_submit
 (config + new candidates)              (+ dHash vs compare set)     (optimize, upload,
                                                                      store, maybe publish)
                                                                             │
                              autoPublish? ──yes──► publishPhotoCandidate ◄──┘
                                   │no                 (GBP media + WP media/gallery)
                                   ▼
                     Tools → GBP → Photos → Approve ────┘
```

## Data model (additive migration)

**`PhotoAutomationConfig`** (one per client, `clientAccountId @unique`)
- `autoPublish Boolean @default(false)`
- `maxPerRun Int @default(5)` (1–10)
- `photosFolderId String?`: null → auto-detect a "Project Photos" subfolder of
  `Project.googleDriveFolderId`, else the project root folder
- `optimizedFolderId String?`: on first run, find-or-create "Optimized Photos" inside
  the photos folder (reuses the SEO agent's existing folder when present)
- `geoPoints Json?`: `[{ city, state, lat, lng }]`, geocoded on save (OSM Nominatim, cached)
- `wpSiteUrl String?` (default suggestion: `ClientAccount.website`), `wpUsername String?`,
  `wpAppPasswordEnc String?` (AES-256-GCM via `lib/agents/security/crypto.ts`),
  `wpGalleryPageId Int?`
- timestamps

**`PhotoCandidate`** (`@@unique([clientAccountId, sourceFileId])`)
- `status`: `PENDING_APPROVAL | PUBLISHED | PARTIAL | HELD | REJECTED_AI | REJECTED_TEAM | FAILED`
- `rejectReason`: `IDENTIFYING | NOT_WORK | LOW_QUALITY | DUPLICATE | null`
- `sourceFileId`, `sourceName`, `score Int?`, `runsHeld Int @default(0)`
- `service`, `city`, `state`, `lat`, `lng`, `filename`, `optimizedFileId`,
  `altText`, `caption`, `keywords`, `dHash`
- `gbpLocationName`, `gbpMediaName`, `gbpError`, `wpMediaId Int?`, `wpUrl`, `wpError`
- `skillRunId String?`, `decidedByUserId String?`, `publishedAt`, `autoPublished Boolean`
- `usage Json?`: `{ servicePage, lsa, social, blogPr, linkBuilding }` booleans the team
  ticks in the table (Website/Gallery + GBP Post derive from `wpMediaId` / `gbpMediaName`)
- `notes String?`: "Notes / URL where used", team-editable
- `@@index([clientAccountId, status])`

"Processed" = any status except `HELD`. `FAILED` can be retried from the GBP view.

## MagnetOS MCP tools (`src/lib/photos/mcp-tools.ts` → `registerPhotoTools(server)`)

1. **`photo_run_context({ clientAccountId })`** → `{ blocked: string|null, clientName, clientSlug, services[], geoPoints[], maxPerRun, autoPublish, candidates: [{ sourceFileId, name, folderPath, createdTime, held?: { score, runsHeld } }] }`.
   Lists images (jpg/jpeg/png/heic/webp) recursively under the photos folder,
   excluding the Optimized folder and every processed `sourceFileId`. Caps the
   candidate list at 40 per run (oldest first) so one huge upload can't blow the run.
   `blocked` when: no Drive, no photos folder resolvable, no GBP location, empty
   `geoPoints`, or empty services.
2. **`photo_preview({ clientAccountId, sourceFileId, size? })`** → MCP **image** content
   (≤1024px JPEG by default, from Drive's `thumbnailLink` so HEIC works; `size: 2048`
   = "look closer" for photos with house fronts, cars or signs) + text
   `{ dHash, duplicateOf: null | { kind: "gbp"|"candidate", distance } }`.
   The compare set = live GBP photos (new `listMedia` in `lib/gbp/api.ts`, v4
   `GET {location}/media`, hashing each `thumbnailUrl`) +
   `PENDING_APPROVAL`/`PUBLISHED` candidates' dHashes; cached per client for 1h.
3. **`photo_submit({ clientAccountId, skillRunId?, picked[], held[], rejected[] })`**
   - `picked`: `{ sourceFileId, score, service, city, altText, caption, keywords }`
   - `held`: `{ sourceFileId, score }` · `rejected`: `{ sourceFileId, reason }`
   Server side, in order: validate (picked ≤ `maxPerRun`, city ∈ geoPoints, service ∈
   services) → in-run dedupe (two picks with dHash distance ≤ 8: lower score becomes
   `REJECTED_AI/DUPLICATE`) → allocate filenames `[slug]_[service]_[city-st]_[NN].jpg`
   (NN continues from existing candidates for that service+city) → optimize each
   (download full-res; HEIC via Drive rendition `=s2048`; sharp rotate/resize 2048
   edge/q85 JPEG; strip all EXIF; write GPS via `piexifjs`) → upload to the
   Optimized folder, anyone-with-link reader → upsert `PhotoCandidate` rows
   (`PENDING_APPROVAL`; held → `HELD` with `runsHeld+1`) → if `autoPublish`,
   publish each. Idempotent per `sourceFileId` (already-processed ids are skipped).
   Returns `{ headline, counts }` for the agent's summary.

## Publishing (`src/lib/photos/publish.ts` → `publishPhotoCandidate(id, actor)`)

1. **GBP:** `uploadMedia(location, driveDirectUrl(optimizedFileId))` on the client's
   first linked location. Stores `gbpMediaName` or `gbpError`.
2. **WordPress** (only when WP creds set; `src/lib/wordpress/client.ts`, Basic auth
   with the application password): upload bytes to `/wp-json/wp/v2/media` with
   `alt_text`, `caption`, `title`. If `wpGalleryPageId` is set, fetch the page with
   `context=edit`, insert a `wp:image` into its **first `core/gallery` block** and
   update. No gallery block found → media stays in the library, `wpError` notes it
   (we never restructure a page). Page builders (Elementor etc.) are out of scope.
3. No Google Sheet (decided 2026-09-28): the **Photos table** in Tools → GBP is the
   manifest.
4. Status: both targets OK (or WP not configured) → `PUBLISHED`; one failed →
   `PARTIAL`; both failed → `FAILED`.

## The agent prompt (seed `scripts/seed-photo-optimization-skill.ts`)

Skill `photo_optimization` (CLAUDE_CODE, `magnetos-runner`) + Automation
`photo-optimization` (`0 18 1 * *`, seeded **disabled**, `digestChannel` =
`photo-optimization`). Prompt steps:
1. `photo_run_context`. `blocked` → return `BLOCKED — <reason>`. No candidates →
   `NO_NEW_PHOTOS`.
2. For each candidate, `photo_preview` (again with `size: 2048` when a house front,
   vehicle or sign is visible), then decide: reject (`IDENTIFYING`: readable
   house number, plate, street sign, customer face, any customer detail — never
   crop/blur; `NOT_WORK`; `LOW_QUALITY`; `DUPLICATE` when `duplicateOf` is set) or
   score 1–10 (finished work shown clearly, sharp/lit, fits a listed service; held
   photos keep their score + `runsHeld`).
3. Pick the top `maxPerRun` (variety breaks ties, then older). Others → held.
4. For each pick choose service + city (city named in folder/filename wins; else
   rotate), write alt text `[Service] in [City], [ST] | [Client]`, a 1–2 sentence
   caption (no dashes/emojis/hashtags), 3–5 keywords.
5. `photo_submit` once; return its headline + one line per reject reason.

The earlier draft at `claude-sidecar/.claude/skills/photo-optimization/SKILL.md` is
superseded by this prompt and gets deleted (it was never committed).

## UI

**Automations → Photo Optimization → Clients tab:** existing enroll / Run now /
Discord toggles, plus a **Photo settings** button per row (only for this
automation's key) opening a sheet: auto-publish, max per run, photos folder
(picker showing the resolved default), locations (add "City, ST" → geocoded, lat/lng
editable), WordPress site / username / app password (write-only) / gallery page +
a **Test WordPress connection** button.

**Tools → GBP → Photos view** (new tab beside Reviews / Posts, same client picker):
- Status strip: enrollment **Switch** (calls `setAutomationClientEnrollment`),
  auto-publish on/off (read-only), last run headline + time, next run,
  "Manage in Automations →" link.
- **Photos table** (replaces the Google Sheet manifest), filter chips
  All / Pending / Published / Held / Rejected with counts. Columns mirror the old
  sheet: `#`, thumbnail + **File Name** (links to the Drive file), **Service**,
  **Location**, **Alt Text**, **Caption**, **Keywords**, **Date Added**, **Status**
  (chip; reject reason / error on hover), usage checkboxes **Website/Gallery** and
  **GBP Post** (read-only, link to the live item when set), **Service Page**,
  **LSA**, **Social/Reel**, **Blog/PR**, **Link Building** (team-editable), and
  **Notes / URL Where Used** (inline edit). Sticky header, horizontal scroll on
  narrow screens, CSV export button.
- Row actions by status: Pending → edit alt/caption, **Approve** / **Reject**;
  PARTIAL/FAILED → **Retry**; Rejected by AI → **Restore** (back to candidate);
  bulk Approve for selected pending rows.
- Matches `docs/ui-patterns.md`; verified light + dark.

## Access & guardrails

- Server actions: `requireAdminOrManager()`. MCP tools: `validateApiKey` like the rest.
- Active clients only (the Automations fan-out already filters).
- Publishing is the only outward write; it only happens on approve or `autoPublish`.
- Writes gated on `isGbpConfigured()` and `isDriveConfigured()`.
- Sidecar usage cap: one agent run per client per month, ≤ 40 previews.

## Testing

Jest: filename allocation + NN continuation, in-run dedupe, dHash distance,
EXIF strip + GPS write round-trip, config patch/validation, candidate state
transitions, `photo_submit` idempotency, publish status matrix (GBP/WP mocked),
WordPress gallery-block insertion (block present / absent), context `blocked`
cases. Manual: one Run now on a pilot client with approval on, then approve one
photo and confirm it on GBP + WP (needs your OK and a pilot client).

## Out of scope (v1)

Per-client cadence (the automation cron is shared), page-builder galleries,
choosing photos to fill service gaps on the listing, reusing optimized photos in
GBP Posts, video.
