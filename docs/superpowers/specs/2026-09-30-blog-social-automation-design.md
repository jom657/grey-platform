# Blog & Social Automation — Design

**Date:** 2026-09-30 · **Roadmap:** Bryce goal 5 (in-house Fooch Brain / SoMePoster replacement) · **Status:** approved design, not built

## Goal

Per client, on a schedule, MagnetOS writes an SEO blog post, publishes it to the client's WordPress site, and writes a matching post for each social channel the client uses — then publishes those itself. No third-party posting tool is subscribed to; MagnetOS owns the features.

This spec is **project 1 of 2**: the content engine plus the WordPress and GBP channels. Every other channel is shown as **Manual** (copy button) until its connector ships. **Project 2** is the Facebook + Instagram connector (own spec; start Meta Business Verification + App Review now because it takes weeks). LinkedIn, X, Pinterest, TikTok and YouTube follow as separate connector specs.

## Decisions

| Question | Decision |
|---|---|
| Build vs buy | Build in MagnetOS. No SoMePoster / Fooch subscription |
| Topic source | Team-queued topic first; otherwise the agent picks from GSC striking-distance queries (fallback: service × city) |
| Cadence | Per client: monthly (default), biweekly or weekly |
| Approval | Approval by default; per-client auto-publish (same as Photos) |
| Featured image | Client's own optimized photos (from the Photo Optimization Drive folder); AI image as fallback |
| Architecture | Photos pattern: sidecar agent writes via MCP tools; MagnetOS validates, stores and publishes |
| Independence | Own config, tables, WordPress credentials and GBP publishing record. Reuses libraries only (WordPress client, GBP `createLocalPost`, image generator) — never another automation's queue or state |

## Architecture

```
Automations scheduler (per-minute tick; this automation's cron is WEEKLY, Mondays 6 PM PHT)
  → fan-out: every enrolled + enabled client (the shared scheduler has no per-client
    due filter and must stay automation-agnostic); blog_run_context returns
    blocked = "NOT_DUE" for clients whose nextDueAt is in the future, and the agent
    stops immediately
  → sidecar: claude -p with the blog_syndication skill (magnetos-runner)
       agent → blog_run_context(clientAccountId)          [MCP, MagnetOS]
       agent → photo_preview(...) (optional, existing)    [MCP, MagnetOS]
       agent → blog_submit(clientAccountId, runId, ...)    [MCP, MagnetOS]
  → MagnetOS: validate → store BlogPost + SocialPost rows → advance nextDueAt
       autoPublish ? publishBlogPost(id) : wait in Tools → Content → Blog
publishBlogPost: WordPress first (need live URL) → each enabled channel connector
```

## Data model (additive migration `20260930000000_blog_social`)

```prisma
enum BlogCadence { WEEKLY BIWEEKLY MONTHLY }
enum BlogPostStatus { PENDING_APPROVAL PUBLISHING PUBLISHED PARTIAL FAILED REJECTED }
enum BlogTopicSource { QUEUED AGENT }
enum BlogTopicStatus { QUEUED USED }
enum SocialChannel { GBP FACEBOOK INSTAGRAM LINKEDIN X PINTEREST }
enum SocialPostStatus { PENDING PUBLISHED FAILED SKIPPED MANUAL }

model BlogAutomationConfig {
  id               String        @id @default(cuid())
  clientAccountId  String        @unique
  clientAccount    ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  cadence          BlogCadence   @default(MONTHLY)
  nextDueAt        DateTime?     // null = due now
  autoPublish      Boolean       @default(false)
  channels         SocialChannel[] // channels that get a variant (WordPress is implicit)
  wpSiteUrl        String?
  wpUsername       String?
  wpAppPasswordEnc String?       // AES-256-GCM via lib/agents/security/crypto
  wpCategoryId     Int?
  createdAt        DateTime      @default(now())
  updatedAt        DateTime      @updatedAt
}

model BlogTopic {
  id              String          @id @default(cuid())
  clientAccountId String
  topic           String
  keyword         String?
  notes           String?
  position        Int             // queue order
  status          BlogTopicStatus @default(QUEUED)
  createdById     String
  createdAt       DateTime        @default(now())
  @@index([clientAccountId, status, position])
}

model BlogPost {
  id               String          @id @default(cuid())
  clientAccountId  String
  topicId          String?         // set when the topic came from the queue
  topicSource      BlogTopicSource
  topic            String
  keyword          String
  title            String
  slug             String
  metaDescription  String
  html             String          @db.Text
  imageSource      String?         // "PHOTO" | "AI" | null (none)
  imageDriveFileId String?
  imagePrompt      String?
  status           BlogPostStatus  @default(PENDING_APPROVAL)
  wpPostId         Int?
  wpUrl            String?
  error            String?
  note             String?
  approvedById     String?
  publishedAt      DateTime?
  createdAt        DateTime        @default(now())
  updatedAt        DateTime        @updatedAt
  socialPosts      SocialPost[]
  @@index([clientAccountId, createdAt])
  @@index([status])
}

model SocialPost {
  id          String           @id @default(cuid())
  blogPostId  String
  blogPost    BlogPost         @relation(fields: [blogPostId], references: [id], onDelete: Cascade)
  channel     SocialChannel
  text        String           @db.Text
  status      SocialPostStatus @default(PENDING)
  externalId  String?
  url         String?
  error       String?
  publishedAt DateTime?
  @@unique([blogPostId, channel])
}
```

## MCP tools (`src/lib/blog/mcp-tools.ts`, registered on `/api/mcp`)

### `blog_run_context({ clientAccountId })`
Returns:
- `client`: name, website, services, service areas (client hub + AI Context)
- `topic`: `{ source: "QUEUED", id, topic, keyword?, notes? }` for the oldest queued topic, else `{ source: "AGENT", suggestions: [...] }` — 3–5 GSC striking-distance queries (position 4–20, by impressions, via the existing single-client GSC query in `lib/magnet/detailed-queries.ts`), minus queries already covered by recent titles/slugs; fallback service × city when the client has no GSC data / `magnetClientId`
- `recentPosts`: last 20 `{ title, url }` from WordPress (`GET /wp/v2/posts`) + MagnetOS `BlogPost` rows — for de-duplication and internal links
- voice: not returned here — the client's AI Context is already injected into every Automations run via `clientAccountId`
- `blocked`: `NOT_DUE` (nextDueAt in the future), or a setup problem (no WordPress creds, no website, client missing)
- `photos`: up to 12 `{ driveFileId, name }` from the client's Optimized Photos folder (`PhotoAutomationConfig.optimizedFolderId`, read-only) — names encode service + city
- `channels`: enabled channels with their limits

### `blog_submit({ clientAccountId, topicId?, keyword, title, slug, metaDescription, html, image, social })`
- `image`: `{ driveFileId }` | `{ generate: "<prompt>" }` | `null`
- `social`: `{ GBP?: string, FACEBOOK?: string, INSTAGRAM?: string, LINKEDIN?: string, X?: string, PINTEREST?: string }`

Validation (`src/lib/blog/validate.ts`) — failures return a precise error so the agent can fix and resubmit once:
- title ≤ 60 chars, meta ≤ 155, body 800–1,500 words, ≥ 2 H2
- HTML sanitized to an allowlist (p, h2, h3, ul, ol, li, strong, em, a, blockquote)
- every internal link on the client's domain; ≥ 2 internal links
- slug slugified + made unique against WordPress (`?slug=`) and MagnetOS rows
- `driveFileId` must be in the client's Optimized Photos folder
- only enabled channels; limits: GBP ≤ 1,500, X ≤ 280, INSTAGRAM ≤ 2,200 (no link), others ≤ 3,000
- **claim:** `updateMany({ where: { id, OR: [{ nextDueAt: null }, { nextDueAt: { lte: now } }] }, data: { nextDueAt: advance(now, cadence) } })` must return count 1, else `NOT_DUE` — this is the one-post-per-due-period guarantee (a second submit in the same run fails). If anything after the claim throws before the `BlogPost` is stored, `nextDueAt` is restored

On success: resolve image (AI → `generateImage` + Drive upload into the project's AI-images folder), create `BlogPost` + `SocialPost` rows (`PENDING`, or `MANUAL` when the channel has no connector), mark a queued topic `USED`, then `publishBlogPost` if `autoPublish`.

## Skill

New `blog_syndication` skill + `blog-social` Automation (seeded **disabled** by `scripts/seed-blog-social-skill.ts`, mirroring `seed-photo-optimization-skill.ts`), `magnetos-runner`. Prompt rules: local-SEO structure, client voice, no invented facts / prices / guarantees / reviews, no keyword stuffing, one post per run, call `blog_submit` exactly once (one retry on validation error).

## Publishing (`src/lib/blog/publish.ts`)

1. **WordPress** (`src/lib/wordpress/client.ts` gains `wpCreatePost`, `wpDetectSeoPlugin`, `wpListPosts`):
   - upload featured image (`wpUploadMedia`, alt = keyword-aware description)
   - `POST /wp/v2/posts` `{ status: "publish", title, slug, content, excerpt: meta, categories, featured_media }`
   - meta description: always sent as `excerpt`. Additionally sent as `meta._yoast_wpseo_metadesc` (Yoast) or `meta.rank_math_description` (RankMath) when `wpDetectSeoPlugin` finds that plugin **and** the key is REST-writable (WordPress silently drops unregistered meta keys; the response is checked and a "meta description not set — add it in WordPress" warning is shown on the row when it didn't stick)
   - persist `wpPostId` + `wpUrl` **immediately**; a retry with `wpPostId` set skips creation
   - failure → `FAILED` with error; social channels are **not** attempted
2. **Channels** (`src/lib/blog/channels/*.ts`, one interface):
   ```ts
   interface ChannelConnector {
     channel: SocialChannel;
     isConnected(clientAccountId: string): Promise<boolean>;
     publish(input: { clientAccountId: string; text: string; link: string; imageUrl?: string }):
       Promise<{ externalId: string; url?: string }>;
   }
   ```
   - `gbp.ts`: resolves the client's linked GBP location, calls `createLocalPost` with a LEARN_MORE CTA → `wpUrl`, image via `driveDirectUrl`. Records only in `SocialPost` (not `GbpPost`).
   - unconnected channels stay `MANUAL`.
3. **Status:** all non-manual channels published → `PUBLISHED`; any failed → `PARTIAL`; WordPress failed → `FAILED`. Per-channel **Retry** re-runs only that channel.

## UI

- **Automations → Blog & Social** (`/automations/blog-social`): standard automation page. Per-client gear → **Blog settings** sheet: cadence, auto-publish, channels, WordPress URL / user / app password (prefilled from Photo settings when present) + **Test connection**, category picker, **Make due now** button (clears `nextDueAt`, for pilots / Run now), **topic queue** (add / reorder / delete).
- **Tools → Content** (`/tools/content`, ADMIN/MANAGER; Blog tab): results table — client, title, topic + source badge, image thumb, status pill, per-channel icons, date; filters by client/status.
- **Row side panel:** rendered blog preview, social previews, editable title / meta / social texts, **Approve & publish**, **Reject** (note; queued topic returns to `QUEUED`), per-channel **Retry**, **Copy** for manual channels, **Open post**.
- Body is read-only in MagnetOS (edit in WordPress, or reject with a note).
- Discord digest per run → `DISCORD_WEBHOOK_BLOG_SYNDICATION` (missing = no-op).
- Follows `docs/ui-patterns.md`; verify light + dark.

## Errors

| Case | Behavior |
|---|---|
| Sidecar / agent fails for a client | SkillRun FAILED; `nextDueAt` unchanged (never claimed); queued topic stays queued |
| Duplicate submit in one run | Second claim finds `nextDueAt` in the future → `NOT_DUE` |
| WordPress credentials bad | `FAILED` + "Fix WordPress settings" hint |
| GBP not linked / token expired | GBP `FAILED` with reason; retry after reconnecting |
| No photo and AI image fails | Publish without featured image; warning on the row |
| Overlapping runs | Same atomic `nextDueAt` claim — only one submit wins |

## Testing (Jest)

- `validate.ts`: sanitizer, limits, word range, internal-link domain check, slug uniqueness, photo ownership, channel gating
- topic selection: queue first, striking-distance filtering vs recent posts, service × city fallback
- `wpCreatePost` request shape, SEO-plugin detection, retry skips existing `wpPostId`
- `publishBlogPost` ordering + status matrix (PUBLISHED / PARTIAL / FAILED)
- GBP connector + MANUAL fallback
- cadence → `nextDueAt`

## Out of scope

Facebook / Instagram connector (project 2, own spec), LinkedIn / X / Pinterest / TikTok / YouTube connectors, time-of-day scheduling, in-app body editor, post analytics, Magnet's own blog.

## Env

- `DISCORD_WEBHOOK_BLOG_SYNDICATION` (optional)
- No new API keys for project 1 (WordPress app passwords are per client in the DB; GBP uses the existing OAuth).

## Addendum (2026-09-30): Create post + choose where it goes

- **Create post:** Tools → Content → Create post (client + optional topic/keyword). Sets `BlogAutomationConfig.manualRequestedAt` (valid 1h, cleared after the run), topic goes to the top of the queue, the skill runs for that client now. The draft (`BlogPost.manual = true`) never auto-publishes and doesn't move `nextDueAt`.
- **Choose targets:** the post panel lists WordPress + each channel; "Publish to" checklist + **Publish now**, and **Post now** / **Retry** per item. `publishBlogTargets(id, { wordpress, channels })`.
- **WordPress optional:** a client without WordPress creds still gets posts (website still required for links). Social without WordPress goes out with no link; GBP has no Learn more button.
- **Status:** untried targets don't count; nothing tried = Draft / Awaiting approval; any failure = Partly published (or Failed if nothing worked); else Published.
- **Edits:** title/meta until WordPress is live; each social text until that channel is posted. Reject only while nothing is live.
