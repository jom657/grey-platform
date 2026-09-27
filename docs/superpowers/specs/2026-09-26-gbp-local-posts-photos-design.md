# GBP Local Posts & Photos Automation — Design Spec

**Date:** 2026-09-26
**Status:** Draft for review
**Branch (planned):** `feat/gbp-local-posts` (off `staging`)
**Extends:** `2026-09-17-gbp-reputation-manager-design.md` (the shipped review-reply tool + per-client `GbpAutomationConfig`)

## Goal

Add **AI-generated Google Business Profile posts** (Standard "What's new" updates
with a call-to-action) and **photo uploads** to the existing GBP automation tool.
Posts are drafted on a per-client schedule, gated behind human approval by default,
with an opt-in fully-automatic mode per client. Images come from a per-client Drive
folder (real job photos) with manual attach as override. This is the **"Content"
phase** of the capacity-scaling initiative (`project_capacity_scaling`) and a sibling
of the review-reply automation — it reuses that feature's config + scheduler + alert
patterns.

## Live API feasibility (verified 2026-09-26)

Probed read-only against a real client location (`accounts/.../locations/...`,
Mighty Moose Gutter Services) with the agency `business.manage` token:

| Endpoint | Result |
|---|---|
| `v4 .../localPosts` (list) | ✅ 200 |
| `v4 .../media` (list) | ✅ 200 |
| `v1 businessprofileperformance` | ✅ 200 (separate feature, not this spec) |
| `v1 mybusinessqanda` | ❌ 404 — API not enabled in Cloud project (separate feature) |

**Writes are NOT yet verified.** Local Posts + media live on the v4 surface
(`mybusiness.googleapis.com/v4`) — the same "deprecated but kept-alive" API we
already use for review replies. Google keeps v4 alive because posts + media were
never migrated to the v1 APIs; there is no replacement. Low long-term risk, worth
one sentence to clients.

**Gate:** Task 1 of implementation is a single real test post + photo to a
location the user names, confirm it appears in the listing, then delete it — before
any of this ships.

## Decisions (locked)

1. **Client anchor:** `ClientAccount` + `clientAccountId`, same as reviews. Posts key
   off the existing `GbpLocationLink` mapping.
2. **Control model:** *gated default + per-client opt-in auto* (mirrors the LSA
   auto-rate `autoRateAutoSubmit` toggle). `postsEnabled` drafts + queues for
   approval; `postAutoPublish` (opt-in, off by default, amber-warned in UI) publishes
   high-confidence drafts directly.
3. **Content source:** per-client selectable strategy, **one strategy per client**
   (v1). Four pluggable providers: profile+angles, topic calendar, signal-driven,
   KB-grounded.
4. **Post type:** `STANDARD` (What's new) + a CTA button only for v1. Offers/Events
   deferred.
5. **Images:** pull from a per-client Drive folder (real photos); manual attach at
   approval as override. **No AI-gen, no text-only.** Fully-auto with no image
   available → **falls back to the approval queue** (never posts text-only).
6. **Independence:** review automation fields (`enabled`, `monitorEnabled`,
   `replyMode`) are untouched. Posts get their own toggles and their own scheduler
   tick. No shared-path coupling (`feedback_automations_independent`).
7. **Active clients only:** `client_status IS DISTINCT FROM false`
   (`feedback_active_clients_only`), same guard as every other automation.
8. **Migration:** additive only — new model + new columns. `migrate diff` +
   `migrate deploy` against the shared VPS DB. **Never** `migrate reset`.

## Data model

### New model `GbpPost`
One row per drafted/published post.

- `id` (cuid), `clientAccountId` (FK → `ClientAccount`, cascade), `locationName`
  (`accounts/*/locations/*`)
- `status` — new enum `GbpPostState`: `QUEUED` | `PUBLISHED` | `FAILED` | `DISCARDED`
- `body` (`@db.Text`) — the post copy
- `angle` (String?) — the angle/topic the provider used (for variety tracking)
- `contentStrategy` (String) — which provider generated it (enum value)
- `ctaType` (String?) — `LEARN_MORE` | `CALL` | `BOOK` | `ORDER` | `SIGN_UP` | `SHOP`
- `ctaUrl` (String?)
- `imageDriveFileId` (String?), `imageUrl` (String?), `imageSource` (String?) —
  `DRIVE` | `MANUAL`
- `googlePostName` (String?) — the created v4 `localPosts/*` resource name
- `publishedAt` (DateTime?), `publishedByUserId` (String?), `autoPublished`
  (Boolean @default(false))
- `error` (String?), `createdAt`, `updatedAt`
- Indexes: `@@index([clientAccountId, status])`, `@@index([clientAccountId, createdAt])`

### Extend `GbpAutomationConfig` (new post block — additive columns)
Review fields stay exactly as-is. Add:

- `postsEnabled` (Boolean @default(false))
- `postAutoPublish` (Boolean @default(false)) — opt-in fully-auto
- `postContentStrategy` (String @default("PROFILE_ANGLES")) — one of
  `PROFILE_ANGLES` | `TOPIC_CALENDAR` | `SIGNAL_DRIVEN` | `KB_GROUNDED`
- `postCadence` (String @default("WEEKLY")) — `WEEKLY` | `TWICE_WEEKLY` |
  `BIWEEKLY` | `MONTHLY`
- `nextPostAt` (DateTime?) — scheduler bookkeeping
- `postDriveFolderId` (String?) — the client's GBP photos Drive folder
- `postCtaType` (String @default("LEARN_MORE")), `postCtaUrl` (String?) — CTA
  defaults (URL falls back to client website)
- `postInstructions` (String? @db.Text) — freeform steering (voice, do/don't)
- `postTopics` (Json?) — `{ topics: string[], cursor: number }` for the calendar
  strategy
- `postUsedImageFileIds` (Json?) — `string[]` of Drive file IDs already used, so the
  picker rotates instead of repeating

## Content providers

`src/lib/gbp/content/` — an isolated unit per strategy behind one interface.

```ts
export interface PostContext {
  config: GbpAutomationConfig;
  businessInfo: string | null;   // from ClientAccount brain/aiContext
  services: string[] | null;
}
export interface DraftedPost {
  body: string;
  angle: string;
  suggestedCta: { type: string; url: string | null } | null;
}
export interface PostContentProvider {
  readonly key: string;          // matches postContentStrategy enum value
  generate(ctx: PostContext): Promise<DraftedPost>;
}
```

- `profile-angles.ts` — rotates an angle list (service spotlight / seasonal tip /
  FAQ / promo / review highlight), Haiku prompt from `businessInfo` + chosen angle.
- `topic-calendar.ts` — pops `postTopics.topics[cursor]`, advances cursor, Haiku
  expands it. Empty list → holds with a clear error.
- `signal-driven.ts` — reuses existing `GbpReviewRecord` (recent 4–5★ in-window) +
  a static seasonal/holiday calendar + `services`, ranks a signal, Haiku writes it.
- `kb-grounded.ts` — RAG retrieve from the invoking client's KB + Content Library
  voice (reuse `src/lib/agents/retrieval` + `getVoiceExamples`), Haiku writes on-voice.
- `index.ts` — `getPostProvider(strategy): PostContentProvider`.

Shared drafter helper wraps the Haiku call (mirrors `reply-drafter.ts`): on API
error or missing key, **throw** so the caller holds the post in `QUEUED` with the
error — never publish empty/garbage.

## Image pipeline

`src/lib/gbp/media.ts`:
- `pickPostImage(config)` — Drive `files.list` in `postDriveFolderId`, filter image
  MIME types, exclude `postUsedImageFileIds`, pick oldest-unused. Set anyone-with-link
  (reuse the image-gen Drive sharing helper) → return `{ driveFileId, publicUrl }`.
  None available → `null`.
- `uploadMediaToLocation(locationName, sourceUrl)` — v4 `media.create` with
  `{ mediaFormat: "PHOTO", sourceUrl }`. Used by the standalone "Push photos to
  gallery" action.
- Manual attach at approval: file → Drive (or local) → public URL → same `sourceUrl`
  path.

## API layer

`src/lib/gbp/api.ts` additions (gated on `isGbpConfigured()`, reuse `authed()`):
- `createLocalPost(locationName, { summary, cta, mediaSourceUrl }): Promise<string>`
  → `POST {V4}/{locationName}/localPosts` with
  `{ languageCode: "en", summary, topicType: "STANDARD", callToAction?: { actionType, url }, media?: [{ mediaFormat: "PHOTO", sourceUrl }] }`.
  Returns the created `name`.
- `uploadMedia(locationName, sourceUrl): Promise<string>` → `POST {V4}/{locationName}/media`.

## Scheduling & control

New `tickGbpPosts()` in `src/lib/gbp/scheduler.ts`, registered in
`src/lib/scheduler.ts` alongside the review ticks (independent — touches nothing the
review ticks touch). Cadence check: pick configs where `postsEnabled` + active +
`nextPostAt <= now` (or null → first run).

Per client:
1. `provider.generate(ctx)` → draft body/angle/cta.
2. `pickPostImage(config)` → image or null.
3. Create `GbpPost` (status `QUEUED`), record `imageDriveFileId` in
   `postUsedImageFileIds`.
4. If `postAutoPublish` **and** an image is present:
   `createLocalPost(...)` → status `PUBLISHED`, `autoPublished=true`, notify
   "published". On API error → status `FAILED`, keep in queue, notify.
5. Else (gated, or auto with no image): leave `QUEUED`, notify "awaiting approval".
6. Advance `nextPostAt` by `postCadence`.

Errors are per-client and never abort the sweep (same pattern as every existing tick).

## Server actions

`src/actions/gbp-posts.ts` (`requireAdminOrManager()`):
- `listGbpPosts(clientAccountId, status?)`
- `approveGbpPost(postId)` — publish a `QUEUED` post now (atomic claim on status),
  `createLocalPost`, mark `PUBLISHED` + `publishedByUserId`.
- `editGbpPost(postId, { body?, ctaType?, ctaUrl? })`
- `discardGbpPost(postId)`
- `regenerateGbpPost(postId)` — re-run the provider for a fresh draft.
- `attachGbpPostImage(postId, file)` — manual image override.
- `pushPhotosToGallery(clientAccountId, driveFileIds[])` — standalone media upload.
- `saveGbpPostConfig(...)` — the per-client post config panel (validated with Zod;
  additive to the existing GBP config save path, not coupled).

## UI

New **"Posts"** view in `GbpManagerView.tsx`:
- **Approval queue**: `QUEUED` cards — image preview, body, angle chip, CTA, and
  Approve / Edit / Discard / Regenerate. Manual attach control when no image.
- **Published history**: recent `PUBLISHED`/`FAILED` with links to the live post.
- **Config panel**: `postsEnabled` toggle, strategy picker (4 options), cadence,
  Drive folder field, CTA defaults, `postInstructions`, `postTopics` editor (shown
  only for the calendar strategy), and the amber `postAutoPublish` toggle (same
  treatment as the LSA auto-rate auto-submit).

Notifications reuse the existing GBP `notify.ts` channels (Discord / in-app /
WhatsApp): "post awaiting approval" and "post published".

## Testing

Jest:
- Each content provider with a mocked Haiku client (body + angle shape; empty
  topic-list holds).
- `pickPostImage` with mocked Drive list (rotation excludes used IDs; none → null).
- `tickGbpPosts`: gated path leaves `QUEUED`; auto+image publishes; auto+no-image
  falls back to `QUEUED`; cancelled client skipped; cadence advance.
- `createLocalPost` / `uploadMedia`: URL + payload shape via mocked fetch; gated off
  when unconfigured.
- `approveGbpPost` atomic-claim (double-approve publishes once).

## Migration

`prisma/migrations/<ts>_gbp_local_posts/migration.sql` — `CREATE TYPE
"GbpPostState"`, `CREATE TABLE "GbpPost"`, `ALTER TABLE "GbpAutomationConfig" ADD
COLUMN ...` (all new columns nullable or defaulted). Generated via `migrate diff`,
applied via `migrate deploy`. Additive only — safe on the shared prod DB.

## Out of scope (v1)

- Offer / Event post types.
- AI-generated post images (Drive + manual only).
- Text-only posts.
- Multiple content strategies per client (single select in v1).
- Q&A auto-answer and Performance reporting (their own specs, sequenced after this).
- Post analytics (views/clicks per post) — a Performance-API follow-up.

## Open items before "done"

1. **Write verification** (Task 1): one real test post + photo to a user-named
   location, confirm, delete.
2. Per-client **Drive folder** must be created + populated with photos for the Drive
   image source to work (team process, not code).
