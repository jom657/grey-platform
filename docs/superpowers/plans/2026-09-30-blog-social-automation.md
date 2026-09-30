# Blog & Social Automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Per client, on a per-client cadence, MagnetOS writes an SEO blog post (sidecar agent), publishes it to the client's WordPress, and publishes a matching GBP post — with every other social channel stored as a copy-ready Manual draft.

**Architecture:** Mirrors the Photo Optimization automation. A weekly `blog-social` Automation fans out to enrolled clients; the sidecar agent (`blog_syndication` skill, `magnetos-runner`) calls two MagnetOS MCP tools (`blog_run_context`, `blog_submit`). MagnetOS validates, stores `BlogPost` + `SocialPost` rows, and publishes (WordPress first, then channel connectors) on approval or automatically. Results live in Tools → Content; per-client settings in a Blog settings sheet on Automations → Clients.

**Tech Stack:** Next.js 16 server actions, Prisma 7 (additive migration), `@modelcontextprotocol/sdk` + zod, WordPress REST (app-password Basic auth), GBP v4 `createLocalPost`, magnet Postgres (`magnetQuery`) for GSC, `sanitize-html`, Jest.

**Spec:** `docs/superpowers/specs/2026-09-30-blog-social-automation-design.md`

## Global Constraints

- Migrations are **additive only**, generated with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` into `prisma/migrations/20260930000000_blog_social/migration.sql`, applied with `npx prisma migrate deploy`. Never `migrate reset` / `db push` (shared prod DB).
- **Independence:** never read or write `GbpPost`, `PhotoCandidate`, or another automation's state. Reading `PhotoAutomationConfig.optimizedFolderId` / WP fields as a read-only default is allowed; nothing writes to it.
- **Never touch `src/lib/automations/scheduler.ts`** (shared by all automations).
- House copy rule: no em/en dashes in anything published — reuse `clean = (s) => s.replace(/\s*[–—]\s*/g, ", ").trim()`.
- Server actions: `requireAdminOrManager()` from `@/lib/agents/auth` (returns `{ userId, role }`; admits ADMIN / MANAGER / MEMBER — same as Photos).
- UI: follow `docs/ui-patterns.md`; semantic tokens only (no raw rgba whites); verify light + dark.
- Automation key constant: `BLOG_AUTOMATION_KEY = "blog-social"`; skill name `blog_syndication`; Discord channel key `"blog-syndication"` → env `DISCORD_WEBHOOK_BLOG_SYNDICATION`.
- Channel limits: `GBP 1500`, `X 280`, `INSTAGRAM 2200` (no URLs), `FACEBOOK 3000`, `LINKEDIN 3000`, `PINTEREST 500`.
- Blog limits: title ≤ 60, meta 50–155, 800–1500 words, ≥ 2 `<h2>`, ≥ 2 internal links.
- Commit only when the user asks. Stage specific files. Trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Tests: `npx jest <path>`; types: `npx tsc --noEmit`; lint: `npm run lint`.

## File map

| File | Responsibility |
|---|---|
| `prisma/schema.prisma` + migration | enums + 4 models |
| `src/lib/blog/constants.ts` | key, limits, channel list |
| `src/lib/blog/config.ts` | config upsert, patch builder, WP creds, cadence math |
| `src/lib/wordpress/client.ts` (+) | `wpCreatePost`, `wpListPosts`, `wpSlugTaken`, `wpListCategories`, `wpDetectSeoPlugin` |
| `src/lib/blog/topics.ts` | GSC striking-distance, covered-topic filter, service × city fallback |
| `src/lib/blog/context.ts` | `buildBlogContext` |
| `src/lib/blog/validate.ts` | pure validation + sanitizing |
| `src/lib/blog/channels/{types,gbp,index}.ts` | connector interface, GBP connector, registry |
| `src/lib/blog/publish.ts` | `publishBlogPost`, `retrySocialPost` |
| `src/lib/blog/submit.ts` | `submitBlogPost` (claim, image, rows, auto-publish) |
| `src/lib/blog/mcp-tools.ts` | `registerBlogTools` |
| `src/actions/blog.ts` | settings, topics, list, approve/reject/edit/retry |
| `scripts/seed-blog-social-skill.ts` | skill + disabled automation |
| `src/components/automations/BlogSettingsSheet.tsx` | per-client settings + topic queue |
| `src/app/(dashboard)/tools/content/page.tsx`, `src/components/tools/content/{BlogPostsView,BlogPostPanel}.tsx` | results table + side panel |

---

### Task 1: Schema, migration, dependency

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20260930000000_blog_social/migration.sql`
- Modify: `package.json` (sanitize-html)

**Interfaces:**
- Produces: Prisma models `BlogAutomationConfig`, `BlogTopic`, `BlogPost`, `SocialPost`; enums `BlogCadence`, `BlogPostStatus`, `BlogTopicSource`, `BlogTopicStatus`, `SocialChannel`, `SocialPostStatus`.

- [ ] **Step 1: Install sanitizer**

Run: `npm install sanitize-html && npm install -D @types/sanitize-html`
Expected: both added to package.json.

- [ ] **Step 2: Add to `prisma/schema.prisma`** (append at end; add the back-relations to `ClientAccount`)

```prisma
enum BlogCadence {
  WEEKLY
  BIWEEKLY
  MONTHLY
}

enum BlogPostStatus {
  PENDING_APPROVAL
  PUBLISHING
  PUBLISHED
  PARTIAL
  FAILED
  REJECTED
}

enum BlogTopicSource {
  QUEUED
  AGENT
}

enum BlogTopicStatus {
  QUEUED
  USED
}

enum SocialChannel {
  GBP
  FACEBOOK
  INSTAGRAM
  LINKEDIN
  X
  PINTEREST
}

enum SocialPostStatus {
  PENDING
  PUBLISHED
  FAILED
  SKIPPED
  MANUAL
}

// Blog & Social automation — per-client settings. Independent of the photo
// automation: its WordPress creds are its own (the UI only pre-fills them).
model BlogAutomationConfig {
  id               String          @id @default(cuid())
  clientAccountId  String          @unique
  clientAccount    ClientAccount   @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  cadence          BlogCadence     @default(MONTHLY)
  nextDueAt        DateTime? // null = due now; advanced atomically by blog_submit
  autoPublish      Boolean         @default(false)
  channels         SocialChannel[] @default([GBP])
  wpSiteUrl        String?
  wpUsername       String?
  wpAppPasswordEnc String? // AES-256-GCM via lib/agents/security/crypto
  wpCategoryId     Int?
  createdAt        DateTime        @default(now())
  updatedAt        DateTime        @updatedAt
}

model BlogTopic {
  id              String          @id @default(cuid())
  clientAccountId String
  clientAccount   ClientAccount   @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  topic           String
  keyword         String?
  notes           String?
  position        Int
  status          BlogTopicStatus @default(QUEUED)
  createdById     String
  createdAt       DateTime        @default(now())

  @@index([clientAccountId, status, position])
}

model BlogPost {
  id               String          @id @default(cuid())
  clientAccountId  String
  clientAccount    ClientAccount   @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  topicId          String?
  topicSource      BlogTopicSource
  topic            String
  keyword          String
  title            String
  slug             String
  metaDescription  String
  html             String          @db.Text
  imageSource      String? // "PHOTO" | "AI" | null
  imageDriveFileId String?
  imagePrompt      String?
  status           BlogPostStatus  @default(PENDING_APPROVAL)
  wpPostId         Int?
  wpUrl            String?
  error            String?
  warning          String?
  note             String?
  approvedById     String?
  autoPublished    Boolean         @default(false)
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

In `model ClientAccount { ... }` add:

```prisma
  blogConfig BlogAutomationConfig?
  blogTopics BlogTopic[]
  blogPosts  BlogPost[]
```

- [ ] **Step 3: Generate the migration SQL (additive)**

Run:
```bash
mkdir -p prisma/migrations/20260930000000_blog_social
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script > prisma/migrations/20260930000000_blog_social/migration.sql
```
Expected: file contains only `CREATE TYPE`, `CREATE TABLE`, `CREATE INDEX`, `ALTER TABLE ... ADD CONSTRAINT` statements. **If any `DROP` or `ALTER ... DROP` appears, stop and report** — do not apply.

- [ ] **Step 4: Apply + generate client**

Run: `npx prisma migrate deploy && npx prisma generate`
Expected: "1 migration applied"; client regenerated.

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

---

### Task 2: Constants + config library

**Files:**
- Create: `src/lib/blog/constants.ts`, `src/lib/blog/config.ts`
- Test: `src/lib/blog/__tests__/config.test.ts`

**Interfaces:**
- Produces:
  - `BLOG_AUTOMATION_KEY = "blog-social"`, `CHANNEL_LIMITS: Record<SocialChannel, number>`, `ALL_CHANNELS: SocialChannel[]`, `BLOG_LIMITS = { titleMax: 60, metaMin: 50, metaMax: 155, wordsMin: 800, wordsMax: 1500, minH2: 2, minInternalLinks: 2 }`
  - `advanceDue(from: Date, cadence: BlogCadence): Date`
  - `isDue(nextDueAt: Date | null, now: Date): boolean`
  - `getOrCreateBlogConfig(clientAccountId): Promise<BlogAutomationConfig>` — on create, pre-fills WP fields from `PhotoAutomationConfig` when present
  - `BlogConfigInput`, `buildBlogConfigPatch(input): Prisma.BlogAutomationConfigUpdateInput` (throws `BlogConfigError`)
  - `getBlogWpCreds(config): WpCreds | null`

- [ ] **Step 1: Write the failing test** `src/lib/blog/__tests__/config.test.ts`

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogAutomationConfig: { findUnique: jest.fn(), create: jest.fn() },
    photoAutomationConfig: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/agents/security/crypto", () => ({
  encryptKey: (s: string) => `enc(${s})`,
  decryptKey: (s: string) => s.replace(/^enc\((.*)\)$/, "$1"),
}));

import prisma from "@/lib/prisma";
import { advanceDue, isDue, buildBlogConfigPatch, BlogConfigError, getBlogWpCreds, getOrCreateBlogConfig } from "@/lib/blog/config";

const db = prisma as unknown as {
  blogAutomationConfig: { findUnique: jest.Mock; create: jest.Mock };
  photoAutomationConfig: { findUnique: jest.Mock };
};

describe("advanceDue", () => {
  const d = new Date("2026-10-05T18:00:00Z");
  it("adds 7 / 14 days and one calendar month", () => {
    expect(advanceDue(d, "WEEKLY").toISOString()).toBe("2026-10-12T18:00:00.000Z");
    expect(advanceDue(d, "BIWEEKLY").toISOString()).toBe("2026-10-19T18:00:00.000Z");
    expect(advanceDue(d, "MONTHLY").toISOString()).toBe("2026-11-05T18:00:00.000Z");
  });
  it("subtracts a 12h grace so a weekly cron never drifts a week late", () => {
    // Due at the same wall time next period minus 12h.
    expect(advanceDue(d, "WEEKLY", { graceHours: 12 }).toISOString()).toBe("2026-10-12T06:00:00.000Z");
  });
});

it("isDue: null or past is due", () => {
  const now = new Date("2026-10-05T00:00:00Z");
  expect(isDue(null, now)).toBe(true);
  expect(isDue(new Date("2026-10-04T00:00:00Z"), now)).toBe(true);
  expect(isDue(new Date("2026-10-06T00:00:00Z"), now)).toBe(false);
});

describe("buildBlogConfigPatch", () => {
  it("validates url, channels, and encrypts the password", () => {
    const p = buildBlogConfigPatch({
      cadence: "WEEKLY",
      autoPublish: true,
      channels: ["GBP", "FACEBOOK"],
      wpSiteUrl: "https://acme.com/",
      wpUsername: " bob ",
      wpAppPassword: "abcd efgh",
      wpCategoryId: 7,
    });
    expect(p).toEqual({
      cadence: "WEEKLY",
      autoPublish: true,
      channels: ["GBP", "FACEBOOK"],
      wpSiteUrl: "https://acme.com",
      wpUsername: "bob",
      wpAppPasswordEnc: "enc(abcd efgh)",
      wpCategoryId: 7,
    });
  });
  it("rejects http and unknown channels", () => {
    expect(() => buildBlogConfigPatch({ wpSiteUrl: "http://x.com" })).toThrow(BlogConfigError);
    expect(() => buildBlogConfigPatch({ channels: ["MYSPACE" as never] })).toThrow(BlogConfigError);
  });
  it("clears the due date on makeDueNow", () => {
    expect(buildBlogConfigPatch({ makeDueNow: true })).toEqual({ nextDueAt: null });
  });
});

it("getBlogWpCreds needs all three fields", () => {
  expect(getBlogWpCreds({ wpSiteUrl: "https://a.com", wpUsername: "u", wpAppPasswordEnc: null })).toBeNull();
  expect(getBlogWpCreds({ wpSiteUrl: "https://a.com", wpUsername: "u", wpAppPasswordEnc: "enc(p)" })).toEqual({
    siteUrl: "https://a.com",
    username: "u",
    appPassword: "p",
  });
});

it("getOrCreateBlogConfig pre-fills WordPress from Photo settings once", async () => {
  db.blogAutomationConfig.findUnique.mockResolvedValue(null);
  db.photoAutomationConfig.findUnique.mockResolvedValue({ wpSiteUrl: "https://a.com", wpUsername: "u", wpAppPasswordEnc: "enc(p)" });
  db.blogAutomationConfig.create.mockImplementation(({ data }) => Promise.resolve({ id: "b1", ...data }));
  const c = await getOrCreateBlogConfig("cla");
  expect(db.blogAutomationConfig.create).toHaveBeenCalledWith({
    data: { clientAccountId: "cla", wpSiteUrl: "https://a.com", wpUsername: "u", wpAppPasswordEnc: "enc(p)" },
  });
  expect(c.id).toBe("b1");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/lib/blog/__tests__/config.test.ts`
Expected: FAIL — cannot find module `@/lib/blog/config`.

- [ ] **Step 3: Implement `src/lib/blog/constants.ts`**

```ts
import type { SocialChannel } from "@prisma/client";

export const BLOG_AUTOMATION_KEY = "blog-social";

export const ALL_CHANNELS: SocialChannel[] = ["GBP", "FACEBOOK", "INSTAGRAM", "LINKEDIN", "X", "PINTEREST"];

export const CHANNEL_LIMITS: Record<SocialChannel, number> = {
  GBP: 1500,
  FACEBOOK: 3000,
  INSTAGRAM: 2200,
  LINKEDIN: 3000,
  X: 280,
  PINTEREST: 500,
};

export const CHANNEL_LABELS: Record<SocialChannel, string> = {
  GBP: "Google Business Profile",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  LINKEDIN: "LinkedIn",
  X: "X (Twitter)",
  PINTEREST: "Pinterest",
};

export const BLOG_LIMITS = {
  titleMax: 60,
  metaMin: 50,
  metaMax: 155,
  wordsMin: 800,
  wordsMax: 1500,
  minH2: 2,
  minInternalLinks: 2,
} as const;
```

- [ ] **Step 4: Implement `src/lib/blog/config.ts`**

```ts
import type { BlogAutomationConfig, BlogCadence, Prisma, SocialChannel } from "@prisma/client";
import prisma from "@/lib/prisma";
import { encryptKey, decryptKey } from "@/lib/agents/security/crypto";
import type { WpCreds } from "@/lib/wordpress/client";
import { ALL_CHANNELS } from "@/lib/blog/constants";

export class BlogConfigError extends Error {}

const DAY = 86_400_000;

/**
 * Next due date after `from`. A small grace (default 12h) keeps a weekly cron
 * from slipping a whole period when a run lands a few minutes after the due time.
 */
export function advanceDue(from: Date, cadence: BlogCadence, opts: { graceHours?: number } = {}): Date {
  const grace = (opts.graceHours ?? 0) * 3_600_000;
  let next: Date;
  if (cadence === "WEEKLY") next = new Date(from.getTime() + 7 * DAY);
  else if (cadence === "BIWEEKLY") next = new Date(from.getTime() + 14 * DAY);
  else {
    next = new Date(from);
    next.setUTCMonth(next.getUTCMonth() + 1);
  }
  return new Date(next.getTime() - grace);
}

export function isDue(nextDueAt: Date | null, now: Date): boolean {
  return !nextDueAt || nextDueAt.getTime() <= now.getTime();
}

/** Creates the row on first use, pre-filling WordPress from Photo settings (read-only copy). */
export async function getOrCreateBlogConfig(clientAccountId: string): Promise<BlogAutomationConfig> {
  const existing = await prisma.blogAutomationConfig.findUnique({ where: { clientAccountId } });
  if (existing) return existing;
  const photo = await prisma.photoAutomationConfig.findUnique({
    where: { clientAccountId },
    select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
  });
  return prisma.blogAutomationConfig.create({
    data: {
      clientAccountId,
      ...(photo?.wpSiteUrl ? { wpSiteUrl: photo.wpSiteUrl } : {}),
      ...(photo?.wpUsername ? { wpUsername: photo.wpUsername } : {}),
      ...(photo?.wpAppPasswordEnc ? { wpAppPasswordEnc: photo.wpAppPasswordEnc } : {}),
    },
  });
}

export type BlogConfigInput = {
  cadence?: BlogCadence;
  autoPublish?: boolean;
  channels?: SocialChannel[];
  wpSiteUrl?: string | null;
  wpUsername?: string | null;
  wpAppPassword?: string | null; // undefined = keep, "" / null = clear
  wpCategoryId?: number | null;
  makeDueNow?: boolean;
};

export function buildBlogConfigPatch(input: BlogConfigInput): Prisma.BlogAutomationConfigUpdateInput {
  const patch: Prisma.BlogAutomationConfigUpdateInput = {};
  if (input.cadence !== undefined) {
    if (!["WEEKLY", "BIWEEKLY", "MONTHLY"].includes(input.cadence)) throw new BlogConfigError("Invalid cadence");
    patch.cadence = input.cadence;
  }
  if (input.autoPublish !== undefined) patch.autoPublish = input.autoPublish;
  if (input.channels !== undefined) {
    const bad = input.channels.filter((c) => !ALL_CHANNELS.includes(c));
    if (bad.length) throw new BlogConfigError(`Unknown channel: ${bad.join(", ")}`);
    patch.channels = [...new Set(input.channels)];
  }
  if (input.wpSiteUrl !== undefined) {
    const v = input.wpSiteUrl?.trim().replace(/\/+$/, "") || null;
    if (v && !/^https:\/\//.test(v)) throw new BlogConfigError("WordPress URL must start with https://");
    patch.wpSiteUrl = v;
  }
  if (input.wpUsername !== undefined) patch.wpUsername = input.wpUsername?.trim() || null;
  if (input.wpAppPassword !== undefined)
    patch.wpAppPasswordEnc = input.wpAppPassword ? encryptKey(input.wpAppPassword.trim()) : null;
  if (input.wpCategoryId !== undefined) patch.wpCategoryId = input.wpCategoryId || null;
  if (input.makeDueNow) patch.nextDueAt = null;
  return patch;
}

export function getBlogWpCreds(
  config: Pick<BlogAutomationConfig, "wpSiteUrl" | "wpUsername" | "wpAppPasswordEnc">
): WpCreds | null {
  if (!config.wpSiteUrl || !config.wpUsername || !config.wpAppPasswordEnc) return null;
  return { siteUrl: config.wpSiteUrl, username: config.wpUsername, appPassword: decryptKey(config.wpAppPasswordEnc) };
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx jest src/lib/blog/__tests__/config.test.ts`
Expected: PASS.

---

### Task 3: WordPress client additions

**Files:**
- Modify: `src/lib/wordpress/client.ts`
- Test: `src/lib/wordpress/__tests__/client.test.ts` (append)

**Interfaces:**
- Consumes: existing `WpCreds`, `wpFetch` (module-private), `wpUploadMedia`.
- Produces:
  - `wpListPosts(creds, n = 20): Promise<{ id: number; title: string; url: string; slug: string }[]>`
  - `wpSlugTaken(creds, slug): Promise<boolean>`
  - `wpListCategories(creds): Promise<{ id: number; name: string }[]>`
  - `wpDetectSeoPlugin(creds): Promise<"yoast" | "rankmath" | null>`
  - `wpCreatePost(creds, input: { title; slug; html; excerpt; categoryId?: number | null; featuredMediaId?: number | null; seo: "yoast" | "rankmath" | null }): Promise<{ id: number; url: string; metaSet: boolean }>`

- [ ] **Step 1: Append failing tests** to `src/lib/wordpress/__tests__/client.test.ts`

```ts
import { wpCreatePost, wpDetectSeoPlugin, wpSlugTaken, wpListPosts } from "@/lib/wordpress/client";

const creds = { siteUrl: "https://acme.com", username: "u", appPassword: "p" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("blog helpers", () => {
  afterEach(() => jest.restoreAllMocks());

  it("wpCreatePost sends a published post with SEO meta and reports whether meta stuck", async () => {
    const f = jest.spyOn(global, "fetch").mockResolvedValue(
      json({ id: 42, link: "https://acme.com/spring-ac/", meta: { _yoast_wpseo_metadesc: "Meta" } })
    );
    const out = await wpCreatePost(creds, {
      title: "T",
      slug: "spring-ac",
      html: "<p>x</p>",
      excerpt: "Meta",
      categoryId: 3,
      featuredMediaId: 9,
      seo: "yoast",
    });
    expect(out).toEqual({ id: 42, url: "https://acme.com/spring-ac/", metaSet: true });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://acme.com/wp-json/wp/v2/posts");
    expect(JSON.parse(init.body as string)).toEqual({
      status: "publish",
      title: "T",
      slug: "spring-ac",
      content: "<p>x</p>",
      excerpt: "Meta",
      categories: [3],
      featured_media: 9,
      meta: { _yoast_wpseo_metadesc: "Meta" },
    });
  });

  it("wpCreatePost reports metaSet=false when WordPress drops the meta key", async () => {
    jest.spyOn(global, "fetch").mockResolvedValue(json({ id: 1, link: "https://acme.com/a/", meta: {} }));
    const out = await wpCreatePost(creds, { title: "T", slug: "a", html: "", excerpt: "M", seo: "rankmath" });
    expect(out.metaSet).toBe(false);
  });

  it("wpCreatePost without an SEO plugin counts the excerpt as the meta", async () => {
    jest.spyOn(global, "fetch").mockResolvedValue(json({ id: 1, link: "https://acme.com/a/" }));
    expect((await wpCreatePost(creds, { title: "T", slug: "a", html: "", excerpt: "M", seo: null })).metaSet).toBe(true);
  });

  it("wpDetectSeoPlugin reads the REST namespaces", async () => {
    jest.spyOn(global, "fetch").mockResolvedValue(json({ namespaces: ["wp/v2", "yoast/v1"] }));
    expect(await wpDetectSeoPlugin(creds)).toBe("yoast");
  });

  it("wpSlugTaken checks any status", async () => {
    const f = jest.spyOn(global, "fetch").mockResolvedValue(json([{ id: 1 }]));
    expect(await wpSlugTaken(creds, "a b")).toBe(true);
    expect((f.mock.calls[0] as [string])[0]).toBe("https://acme.com/wp-json/wp/v2/posts?slug=a%20b&status=publish,draft,pending,private,future&context=edit");
  });

  it("wpListPosts maps title + link", async () => {
    jest.spyOn(global, "fetch").mockResolvedValue(json([{ id: 1, slug: "a", link: "https://acme.com/a/", title: { rendered: "A &amp; B" } }]));
    expect(await wpListPosts(creds, 5)).toEqual([{ id: 1, slug: "a", url: "https://acme.com/a/", title: "A & B" }]);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/lib/wordpress/__tests__/client.test.ts`
Expected: FAIL — `wpCreatePost` is not exported.

- [ ] **Step 3: Implement** — append to `src/lib/wordpress/client.ts` (update the header comment's first line to "Used by the photo and blog automations")

```ts
const decodeEntities = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&#8217;/g, "'").replace(/&#8211;|&#8212;/g, "-").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");

export async function wpListPosts(
  creds: WpCreds,
  n = 20
): Promise<{ id: number; title: string; url: string; slug: string }[]> {
  const res = await wpFetch(creds, `/posts?per_page=${n}&orderby=date&order=desc&_fields=id,slug,link,title`);
  const rows = (await res.json()) as { id: number; slug: string; link: string; title?: { rendered?: string } }[];
  return rows.map((r) => ({ id: r.id, slug: r.slug, url: r.link, title: decodeEntities(r.title?.rendered ?? "") }));
}

export async function wpSlugTaken(creds: WpCreds, slug: string): Promise<boolean> {
  const res = await wpFetch(
    creds,
    `/posts?slug=${encodeURIComponent(slug)}&status=publish,draft,pending,private,future&context=edit`
  );
  return ((await res.json()) as unknown[]).length > 0;
}

export async function wpListCategories(creds: WpCreds): Promise<{ id: number; name: string }[]> {
  const res = await wpFetch(creds, "/categories?per_page=100&_fields=id,name");
  return ((await res.json()) as { id: number; name: string }[]).map((c) => ({ id: c.id, name: decodeEntities(c.name) }));
}

/** Yoast / RankMath register REST namespaces; the root index lists them. */
export async function wpDetectSeoPlugin(creds: WpCreds): Promise<"yoast" | "rankmath" | null> {
  const res = await fetch(`${creds.siteUrl}/wp-json/`, { headers: headers(creds), signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return null;
  const ns = ((await res.json()) as { namespaces?: string[] }).namespaces ?? [];
  if (ns.some((n) => n.startsWith("yoast/"))) return "yoast";
  if (ns.some((n) => n.startsWith("rankmath/"))) return "rankmath";
  return null;
}

const SEO_META_KEY = { yoast: "_yoast_wpseo_metadesc", rankmath: "rank_math_description" } as const;

/**
 * Create a live post. The meta description always goes in the excerpt; with an
 * SEO plugin it is also sent as that plugin's meta key. WordPress silently drops
 * meta keys that aren't REST-registered, so `metaSet` reports whether it stuck.
 */
export async function wpCreatePost(
  creds: WpCreds,
  input: {
    title: string;
    slug: string;
    html: string;
    excerpt: string;
    categoryId?: number | null;
    featuredMediaId?: number | null;
    seo: "yoast" | "rankmath" | null;
  }
): Promise<{ id: number; url: string; metaSet: boolean }> {
  const body: Record<string, unknown> = {
    status: "publish",
    title: input.title,
    slug: input.slug,
    content: input.html,
    excerpt: input.excerpt,
  };
  if (input.categoryId) body.categories = [input.categoryId];
  if (input.featuredMediaId) body.featured_media = input.featuredMediaId;
  const metaKey = input.seo ? SEO_META_KEY[input.seo] : null;
  if (metaKey) body.meta = { [metaKey]: input.excerpt };
  const res = await wpFetch(creds, "/posts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = (await res.json()) as { id: number; link: string; meta?: Record<string, unknown> };
  const metaSet = !metaKey || j.meta?.[metaKey] === input.excerpt;
  return { id: j.id, url: j.link, metaSet };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest src/lib/wordpress/__tests__/client.test.ts`
Expected: PASS (old + new).

---

### Task 4: Topic selection

**Files:**
- Create: `src/lib/blog/topics.ts`
- Test: `src/lib/blog/__tests__/topics.test.ts`

**Interfaces:**
- Consumes: `magnetQuery`, `isMagnetConfigured` from `@/lib/magnet/db`.
- Produces:
  - `type TopicSuggestion = { keyword: string; impressions: number; position: number; source: "GSC" | "SERVICE_CITY" }`
  - `fetchStrikingQueries(magnetClientId: number): Promise<{ query: string; impressions: number; position: number }[]>`
  - `isCovered(keyword: string, covered: string[]): boolean` — every significant word (≥ 3 chars, not a stopword) of the keyword appears in one covered title/slug
  - `serviceCityIdeas(services: string[], areas: string[], covered: string[], n = 5): TopicSuggestion[]`
  - `suggestTopics(opts: { magnetClientId: number | null; services: string[]; areas: string[]; covered: string[] }): Promise<TopicSuggestion[]>` — up to 5 GSC suggestions not covered; falls back to service × city when fewer than 3

- [ ] **Step 1: Write the failing test**

```ts
jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn(), isMagnetConfigured: jest.fn(() => true) }));

import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import { isCovered, serviceCityIdeas, suggestTopics } from "@/lib/blog/topics";

it("isCovered matches when every significant keyword word is in one covered string", () => {
  const covered = ["AC Repair in Tampa: 5 Signs", "spring-furnace-tune-up"];
  expect(isCovered("ac repair tampa", covered)).toBe(true);
  expect(isCovered("furnace tune up", covered)).toBe(true);
  expect(isCovered("water heater tampa", covered)).toBe(false);
});

it("serviceCityIdeas crosses services × areas and skips covered", () => {
  const out = serviceCityIdeas(["AC Repair", "Duct Cleaning"], ["Tampa, FL", "Brandon, FL"], ["ac repair tampa"], 3);
  expect(out.map((s) => s.keyword)).toEqual(["ac repair brandon", "duct cleaning tampa", "duct cleaning brandon"]);
  expect(out[0].source).toBe("SERVICE_CITY");
});

it("suggestTopics prefers uncovered GSC queries", async () => {
  (magnetQuery as jest.Mock).mockResolvedValue([
    { query: "ac repair tampa", impressions: 900, position: 6.2 },
    { query: "emergency ac repair", impressions: 500, position: 8 },
    { query: "heat pump cost", impressions: 400, position: 11 },
    { query: "duct cleaning near me", impressions: 300, position: 14 },
  ]);
  const out = await suggestTopics({ magnetClientId: 7, services: ["AC Repair"], areas: ["Tampa, FL"], covered: ["ac repair tampa"] });
  expect(out.map((s) => s.keyword)).toEqual(["emergency ac repair", "heat pump cost", "duct cleaning near me"]);
  expect(out[0]).toEqual({ keyword: "emergency ac repair", impressions: 500, position: 8, source: "GSC" });
});

it("suggestTopics falls back to service × city without GSC", async () => {
  (isMagnetConfigured as jest.Mock).mockReturnValue(false);
  const out = await suggestTopics({ magnetClientId: null, services: ["AC Repair"], areas: ["Tampa, FL"], covered: [] });
  expect(out).toEqual([{ keyword: "ac repair tampa", impressions: 0, position: 0, source: "SERVICE_CITY" }]);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/lib/blog/__tests__/topics.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/lib/blog/topics.ts`**

```ts
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";

export type TopicSuggestion = { keyword: string; impressions: number; position: number; source: "GSC" | "SERVICE_CITY" };

const STOP = new Set(["the", "and", "for", "near", "with", "you", "your", "how", "what", "best", "top", "are", "can"]);
const words = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length >= 3 && !STOP.has(w));

/** Positions 4–20 over the last 90 days, ≥ 10 impressions, most impressions first. */
export async function fetchStrikingQueries(magnetClientId: number) {
  const rows = await magnetQuery<{ query: string; impressions: string | number; position: string | number }>(
    `SELECT query,
            SUM(impressions) AS impressions,
            SUM(position * impressions)::float / NULLIF(SUM(impressions), 0) AS position
       FROM google_search_console
      WHERE id_client = $1
        AND date >= CURRENT_DATE - INTERVAL '90 days'
        AND query IS NOT NULL AND query <> ''
      GROUP BY query
     HAVING SUM(impressions) >= 10
        AND SUM(position * impressions)::float / NULLIF(SUM(impressions), 0) BETWEEN 4 AND 20
      ORDER BY SUM(impressions) DESC
      LIMIT 30`,
    [magnetClientId]
  );
  return rows.map((r) => ({ query: r.query, impressions: Number(r.impressions), position: Math.round(Number(r.position) * 10) / 10 }));
}

export function isCovered(keyword: string, covered: string[]): boolean {
  const need = words(keyword);
  if (need.length === 0) return false;
  return covered.some((c) => {
    const have = new Set(words(c));
    return need.every((w) => have.has(w));
  });
}

export function serviceCityIdeas(services: string[], areas: string[], covered: string[], n = 5): TopicSuggestion[] {
  const cities = areas.map((a) => a.split(",")[0].trim()).filter(Boolean);
  const out: TopicSuggestion[] = [];
  for (const s of services) {
    for (const c of cities.length ? cities : [""]) {
      const keyword = `${s} ${c}`.trim().toLowerCase();
      if (!isCovered(keyword, covered)) out.push({ keyword, impressions: 0, position: 0, source: "SERVICE_CITY" });
      if (out.length >= n) return out;
    }
  }
  return out;
}

export async function suggestTopics(opts: {
  magnetClientId: number | null;
  services: string[];
  areas: string[];
  covered: string[];
}): Promise<TopicSuggestion[]> {
  let gsc: TopicSuggestion[] = [];
  if (opts.magnetClientId && isMagnetConfigured()) {
    try {
      gsc = (await fetchStrikingQueries(opts.magnetClientId))
        .filter((q) => !isCovered(q.query, opts.covered))
        .slice(0, 5)
        .map((q) => ({ keyword: q.query, impressions: q.impressions, position: q.position, source: "GSC" as const }));
    } catch (e) {
      console.warn("[blog] GSC topics failed:", e instanceof Error ? e.message : e);
    }
  }
  if (gsc.length >= 3) return gsc;
  return [...gsc, ...serviceCityIdeas(opts.services, opts.areas, opts.covered, 5 - gsc.length)];
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest src/lib/blog/__tests__/topics.test.ts`
Expected: PASS.

---

### Task 5: Run context

**Files:**
- Create: `src/lib/blog/context.ts`
- Test: `src/lib/blog/__tests__/context.test.ts`

**Interfaces:**
- Consumes: `getOrCreateBlogConfig`, `isDue`, `getBlogWpCreds` (Task 2); `wpListPosts` (Task 3); `suggestTopics` (Task 4); `parseServices` from `@/lib/photos/config`; `listImagesRecursive` from `@/lib/photos/drive`; `CHANNEL_LIMITS`.
- Produces:
  - `type BlogContext = { blocked: string | null; clientName: string; website: string | null; domain: string | null; services: string[]; areas: string[]; cadence: BlogCadence; autoPublish: boolean; topic: { source: "QUEUED"; id: string; topic: string; keyword: string | null; notes: string | null } | { source: "AGENT"; suggestions: TopicSuggestion[] }; recentPosts: { title: string; url: string }[]; photos: { driveFileId: string; name: string }[]; channels: { channel: SocialChannel; maxChars: number }[] }`
  - `buildBlogContext(clientAccountId: string, now = new Date()): Promise<BlogContext>`
  - `siteDomain(url: string | null): string | null` (host without `www.`)

- [ ] **Step 1: Write the failing test**

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    blogTopic: { findFirst: jest.fn() },
    blogPost: { findMany: jest.fn() },
    photoAutomationConfig: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/blog/config", () => ({
  ...jest.requireActual("@/lib/blog/config"),
  getOrCreateBlogConfig: jest.fn(),
}));
jest.mock("@/lib/wordpress/client", () => ({ wpListPosts: jest.fn() }));
jest.mock("@/lib/blog/topics", () => ({ suggestTopics: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({ listImagesRecursive: jest.fn() }));

import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig } from "@/lib/blog/config";
import { wpListPosts } from "@/lib/wordpress/client";
import { suggestTopics } from "@/lib/blog/topics";
import { listImagesRecursive } from "@/lib/photos/drive";
import { buildBlogContext, siteDomain } from "@/lib/blog/context";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const now = new Date("2026-10-05T18:00:00Z");
const cfg = {
  cadence: "MONTHLY",
  autoPublish: false,
  nextDueAt: null,
  channels: ["GBP", "X"],
  wpSiteUrl: "https://acme.com",
  wpUsername: "u",
  wpAppPasswordEnc: "x",
};

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findUnique.mockResolvedValue({
    businessName: "Acme Air",
    website: "https://www.acme.com/",
    services: "AC Repair, Duct Cleaning",
    serviceArea: "Tampa, FL; Brandon, FL",
    magnetClientId: 7,
  });
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue(cfg);
  db.blogTopic.findFirst.mockResolvedValue(null);
  db.blogPost.findMany.mockResolvedValue([{ title: "Old", wpUrl: "https://acme.com/old/" }]);
  (wpListPosts as jest.Mock).mockResolvedValue([{ title: "Hello", url: "https://acme.com/hello/", slug: "hello", id: 1 }]);
  (suggestTopics as jest.Mock).mockResolvedValue([{ keyword: "ac repair tampa", impressions: 0, position: 0, source: "SERVICE_CITY" }]);
  db.photoAutomationConfig.findUnique.mockResolvedValue({ optimizedFolderId: "opt" });
  (listImagesRecursive as jest.Mock).mockResolvedValue([{ id: "f1", name: "acme_ac-repair_tampa-fl_01.jpg" }]);
});

it("siteDomain strips scheme, www and path", () => {
  expect(siteDomain("https://www.acme.com/about")).toBe("acme.com");
  expect(siteDomain(null)).toBeNull();
});

it("returns NOT_DUE when nextDueAt is in the future", async () => {
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, nextDueAt: new Date("2026-10-20T00:00:00Z") });
  expect((await buildBlogContext("cla", now)).blocked).toBe("NOT_DUE");
});

it("blocks without WordPress credentials", async () => {
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, wpAppPasswordEnc: null });
  expect((await buildBlogContext("cla", now)).blocked).toMatch(/WordPress/);
});

it("builds the full context with agent suggestions", async () => {
  const c = await buildBlogContext("cla", now);
  expect(c.blocked).toBeNull();
  expect(c.domain).toBe("acme.com");
  expect(c.services).toEqual(["AC Repair", "Duct Cleaning"]);
  expect(c.areas).toEqual(["Tampa, FL", "Brandon, FL"]);
  expect(c.topic).toEqual({ source: "AGENT", suggestions: [{ keyword: "ac repair tampa", impressions: 0, position: 0, source: "SERVICE_CITY" }] });
  expect(c.recentPosts).toEqual([
    { title: "Hello", url: "https://acme.com/hello/" },
    { title: "Old", url: "https://acme.com/old/" },
  ]);
  expect(c.photos).toEqual([{ driveFileId: "f1", name: "acme_ac-repair_tampa-fl_01.jpg" }]);
  expect(c.channels).toEqual([
    { channel: "GBP", maxChars: 1500 },
    { channel: "X", maxChars: 280 },
  ]);
});

it("uses the oldest queued topic first", async () => {
  db.blogTopic.findFirst.mockResolvedValue({ id: "t1", topic: "Spring tune-ups", keyword: "ac tune up", notes: null });
  const c = await buildBlogContext("cla", now);
  expect(c.topic).toEqual({ source: "QUEUED", id: "t1", topic: "Spring tune-ups", keyword: "ac tune up", notes: null });
  expect(suggestTopics).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/lib/blog/__tests__/context.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/lib/blog/context.ts`**

```ts
import type { BlogCadence, SocialChannel } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig, getBlogWpCreds, isDue } from "@/lib/blog/config";
import { wpListPosts } from "@/lib/wordpress/client";
import { suggestTopics, type TopicSuggestion } from "@/lib/blog/topics";
import { parseServices } from "@/lib/photos/config";
import { listImagesRecursive } from "@/lib/photos/drive";
import { CHANNEL_LIMITS } from "@/lib/blog/constants";

export const MAX_PHOTOS = 12;

export type BlogContext = {
  blocked: string | null;
  clientName: string;
  website: string | null;
  domain: string | null;
  services: string[];
  areas: string[];
  cadence: BlogCadence;
  autoPublish: boolean;
  topic:
    | { source: "QUEUED"; id: string; topic: string; keyword: string | null; notes: string | null }
    | { source: "AGENT"; suggestions: TopicSuggestion[] };
  recentPosts: { title: string; url: string }[];
  photos: { driveFileId: string; name: string }[];
  channels: { channel: SocialChannel; maxChars: number }[];
};

export function siteDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

const splitAreas = (raw: string | null | undefined) =>
  (raw ?? "").split(/[\n;|]+/).map((s) => s.trim()).filter(Boolean);

/**
 * Everything one run needs. `blocked` = "NOT_DUE" (skip quietly) or a setup
 * problem the team must fix. Never throws for missing optional data (GSC,
 * WordPress post list, photos) — those just come back empty.
 */
export async function buildBlogContext(clientAccountId: string, now = new Date()): Promise<BlogContext> {
  const [client, config] = await Promise.all([
    prisma.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: { businessName: true, website: true, services: true, serviceArea: true, magnetClientId: true },
    }),
    getOrCreateBlogConfig(clientAccountId),
  ]);
  const base: BlogContext = {
    blocked: null,
    clientName: client?.businessName ?? "",
    website: client?.website ?? null,
    domain: siteDomain(client?.website),
    services: parseServices(client?.services),
    areas: splitAreas(client?.serviceArea),
    cadence: config.cadence,
    autoPublish: config.autoPublish,
    topic: { source: "AGENT", suggestions: [] },
    recentPosts: [],
    photos: [],
    channels: config.channels.map((channel) => ({ channel, maxChars: CHANNEL_LIMITS[channel] })),
  };
  const block = (reason: string): BlogContext => ({ ...base, blocked: reason });

  if (!client) return block("Client not found");
  if (!isDue(config.nextDueAt, now)) return block("NOT_DUE");
  const creds = getBlogWpCreds(config);
  if (!creds) return block("WordPress is not set up (Automations → Blog & Social → Clients → Blog settings)");
  if (!base.domain) return block("No website on the client record (Clients page)");
  if (base.services.length === 0) return block("No services on the client record (Clients page → services)");

  const [queued, wpPosts, ownPosts, photoCfg] = await Promise.all([
    prisma.blogTopic.findFirst({
      where: { clientAccountId, status: "QUEUED" },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: { id: true, topic: true, keyword: true, notes: true },
    }),
    wpListPosts(creds, 20).catch(() => []),
    prisma.blogPost.findMany({
      where: { clientAccountId, status: { not: "REJECTED" } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { title: true, wpUrl: true },
    }),
    prisma.photoAutomationConfig.findUnique({ where: { clientAccountId }, select: { optimizedFolderId: true } }),
  ]);

  const seen = new Set<string>();
  const recentPosts = [
    ...wpPosts.map((p) => ({ title: p.title, url: p.url })),
    ...ownPosts.map((p) => ({ title: p.title, url: p.wpUrl ?? "" })),
  ].filter((p) => {
    const k = p.title.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const topic: BlogContext["topic"] = queued
    ? { source: "QUEUED", ...queued }
    : {
        source: "AGENT",
        suggestions: await suggestTopics({
          magnetClientId: client.magnetClientId,
          services: base.services,
          areas: base.areas,
          covered: recentPosts.flatMap((p) => [p.title, p.url]),
        }),
      };

  const photos = photoCfg?.optimizedFolderId
    ? (await listImagesRecursive(photoCfg.optimizedFolderId, null, 0).catch(() => []))
        .slice(0, MAX_PHOTOS)
        .map((f) => ({ driveFileId: f.id, name: f.name }))
    : [];

  return { ...base, topic, recentPosts, photos };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest src/lib/blog/__tests__/context.test.ts`
Expected: PASS.

---

### Task 6: Submission validation

**Files:**
- Create: `src/lib/blog/validate.ts`
- Test: `src/lib/blog/__tests__/validate.test.ts`

**Interfaces:**
- Produces:
  - `class BlogSubmitError extends Error {}`
  - `type SubmitDraft = { keyword: string; title: string; slug: string; metaDescription: string; html: string; social: Partial<Record<SocialChannel, string>> }`
  - `sanitizeBlogHtml(html: string): string`
  - `countWords(html: string): number`
  - `slugifyBlog(s: string): string` (lowercase, a-z0-9 and dashes, max 70)
  - `validateDraft(draft: SubmitDraft, opts: { domain: string; channels: SocialChannel[] }): { title; slug; metaDescription; html; keyword; social: Partial<Record<SocialChannel, string>> }` — returns cleaned values; throws `BlogSubmitError` listing **every** problem (joined with "; ")

- [ ] **Step 1: Write the failing test**

```ts
import { validateDraft, sanitizeBlogHtml, countWords, slugifyBlog, BlogSubmitError } from "@/lib/blog/validate";

const para = (n: number) => `<p>${Array.from({ length: n }, (_, i) => `word${i}`).join(" ")}</p>`;
const goodHtml =
  `<h2>One</h2>${para(450)}<p><a href="https://acme.com/ac-repair/">AC repair</a> and ` +
  `<a href="https://www.acme.com/contact/">contact</a></p><h2>Two</h2>${para(450)}`;
const good = {
  keyword: "ac repair tampa",
  title: "AC Repair in Tampa: 5 Signs You Need Help",
  slug: "AC Repair Tampa!",
  metaDescription: "Is your AC blowing warm air in Tampa? Here are five signs you need AC repair, and what to do next.",
  html: goodHtml,
  social: { GBP: "Read our new post", X: "New post — AC tips" },
};

it("sanitizes to the allowlist", () => {
  expect(sanitizeBlogHtml('<h1>x</h1><script>bad()</script><p onclick="x" style="a">ok <a href="javascript:x">l</a></p>')).toBe(
    "x<p>ok <a>l</a></p>"
  );
});

it("counts words in text only", () => {
  expect(countWords("<h2>Two words</h2><p>three more words</p>")).toBe(5);
});

it("slugifies", () => {
  expect(slugifyBlog("AC Repair Tampa!")).toBe("ac-repair-tampa");
});

it("accepts a good draft and cleans dashes + slug", () => {
  const out = validateDraft(good, { domain: "acme.com", channels: ["GBP", "X"] });
  expect(out.slug).toBe("ac-repair-tampa");
  expect(out.social.X).toBe("New post, AC tips");
});

it("reports every problem at once", () => {
  try {
    validateDraft(
      {
        ...good,
        title: "x".repeat(61),
        metaDescription: "short",
        html: `<h2>Only</h2>${para(100)}<a href="https://other.com/">x</a>`,
        social: { X: "y".repeat(281), FACEBOOK: "hi" },
      },
      { domain: "acme.com", channels: ["X"] }
    );
    throw new Error("should have thrown");
  } catch (e) {
    expect(e).toBeInstanceOf(BlogSubmitError);
    const m = (e as Error).message;
    expect(m).toMatch(/title/i);
    expect(m).toMatch(/meta description/i);
    expect(m).toMatch(/800/);
    expect(m).toMatch(/H2/);
    expect(m).toMatch(/other\.com/);
    expect(m).toMatch(/internal links/);
    expect(m).toMatch(/X text/);
    expect(m).toMatch(/FACEBOOK is not enabled/);
  }
});

it("rejects links in Instagram text", () => {
  expect(() =>
    validateDraft({ ...good, social: { INSTAGRAM: "see https://acme.com" } }, { domain: "acme.com", channels: ["INSTAGRAM"] })
  ).toThrow(/INSTAGRAM text can't contain links/);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/lib/blog/__tests__/validate.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/lib/blog/validate.ts`**

```ts
import sanitizeHtml from "sanitize-html";
import type { SocialChannel } from "@prisma/client";
import { BLOG_LIMITS, CHANNEL_LIMITS } from "@/lib/blog/constants";

export class BlogSubmitError extends Error {}

export type SubmitDraft = {
  keyword: string;
  title: string;
  slug: string;
  metaDescription: string;
  html: string;
  social: Partial<Record<SocialChannel, string>>;
};

// House copy rule: no em/en dashes in anything we publish.
const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").trim();

export function sanitizeBlogHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ["p", "h2", "h3", "ul", "ol", "li", "strong", "em", "a", "blockquote", "br"],
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto", "tel"],
  }).trim();
}

export function countWords(html: string): number {
  const text = html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");
  return text.split(/\s+/).filter(Boolean).length;
}

export function slugifyBlog(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70).replace(/-+$/, "");
}

const hostOf = (href: string) => {
  try {
    return new URL(href).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
};

export function validateDraft(draft: SubmitDraft, opts: { domain: string; channels: SocialChannel[] }) {
  const problems: string[] = [];
  const L = BLOG_LIMITS;

  const title = clean(draft.title);
  if (!title || title.length > L.titleMax) problems.push(`title must be 1-${L.titleMax} characters (got ${title.length})`);

  const metaDescription = clean(draft.metaDescription);
  if (metaDescription.length < L.metaMin || metaDescription.length > L.metaMax)
    problems.push(`meta description must be ${L.metaMin}-${L.metaMax} characters (got ${metaDescription.length})`);

  const keyword = draft.keyword.trim();
  if (!keyword) problems.push("keyword is required");

  const slug = slugifyBlog(draft.slug || title);
  if (!slug) problems.push("slug is empty");

  const html = sanitizeBlogHtml(draft.html.replace(/\s*[–—]\s*/g, ", "));
  const words = countWords(html);
  if (words < L.wordsMin || words > L.wordsMax) problems.push(`body must be ${L.wordsMin}-${L.wordsMax} words (got ${words})`);
  const h2 = (html.match(/<h2>/g) ?? []).length;
  if (h2 < L.minH2) problems.push(`body needs at least ${L.minH2} H2 headings (got ${h2})`);

  const hrefs = [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
  let internal = 0;
  for (const href of hrefs) {
    const host = hostOf(href);
    if (host === opts.domain) internal += 1;
    else if (host) problems.push(`link to ${host} is not on the client's site (${opts.domain})`);
  }
  if (internal < L.minInternalLinks)
    problems.push(`body needs at least ${L.minInternalLinks} internal links to ${opts.domain} (got ${internal})`);

  const social: Partial<Record<SocialChannel, string>> = {};
  for (const [ch, raw] of Object.entries(draft.social) as [SocialChannel, string | undefined][]) {
    if (raw === undefined) continue;
    if (!opts.channels.includes(ch)) {
      problems.push(`${ch} is not enabled for this client`);
      continue;
    }
    const text = clean(raw);
    if (!text) problems.push(`${ch} text is empty`);
    if (text.length > CHANNEL_LIMITS[ch]) problems.push(`${ch} text must be at most ${CHANNEL_LIMITS[ch]} characters (got ${text.length})`);
    if (ch === "INSTAGRAM" && /https?:\/\//i.test(text)) problems.push("INSTAGRAM text can't contain links");
    social[ch] = text;
  }
  for (const ch of opts.channels) if (!(ch in draft.social)) problems.push(`missing ${ch} text`);

  if (problems.length) throw new BlogSubmitError(problems.join("; "));
  return { keyword, title, slug, metaDescription, html, social };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest src/lib/blog/__tests__/validate.test.ts`
Expected: PASS. (If the sanitizer test's exact output differs only in how `<h1>` text is kept, adjust the expected string to what `sanitize-html` produces with this config and note it; the assertion that `<script>`, `onclick`, `style` and `javascript:` are gone must still hold.)

---

### Task 7: Channel connectors

**Files:**
- Create: `src/lib/blog/channels/types.ts`, `src/lib/blog/channels/gbp.ts`, `src/lib/blog/channels/index.ts`
- Test: `src/lib/blog/__tests__/channels.test.ts`

**Interfaces:**
- Consumes: `createLocalPost` (`@/lib/gbp/api`), `getClientGbpLocationNames` (`@/lib/gbp/linkage`), `isGbpConfigured` (`@/lib/gbp/oauth`).
- Produces:
  - `interface ChannelConnector { channel: SocialChannel; isConnected(clientAccountId: string): Promise<boolean>; publish(input: ChannelPublishInput): Promise<{ externalId: string; url?: string }> }`
  - `type ChannelPublishInput = { clientAccountId: string; text: string; link: string; imageUrl?: string | null }`
  - `getConnector(channel: SocialChannel): ChannelConnector | null` — only GBP today

- [ ] **Step 1: Write the failing test**

```ts
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: jest.fn(() => true) }));
jest.mock("@/lib/gbp/api", () => ({ createLocalPost: jest.fn() }));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn() }));

import { createLocalPost } from "@/lib/gbp/api";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { getConnector } from "@/lib/blog/channels";

it("only GBP has a connector today", () => {
  expect(getConnector("GBP")?.channel).toBe("GBP");
  expect(getConnector("FACEBOOK")).toBeNull();
});

it("GBP posts with a Learn more button to the blog", async () => {
  (getClientGbpLocationNames as jest.Mock).mockResolvedValue(["accounts/1/locations/2"]);
  (createLocalPost as jest.Mock).mockResolvedValue("accounts/1/locations/2/localPosts/9");
  const out = await getConnector("GBP")!.publish({ clientAccountId: "cla", text: "Hi", link: "https://acme.com/a/", imageUrl: "https://img" });
  expect(createLocalPost).toHaveBeenCalledWith("accounts/1/locations/2", {
    summary: "Hi",
    cta: { actionType: "LEARN_MORE", url: "https://acme.com/a/" },
    mediaSourceUrl: "https://img",
  });
  expect(out).toEqual({ externalId: "accounts/1/locations/2/localPosts/9" });
});

it("GBP isConnected needs a linked location", async () => {
  (getClientGbpLocationNames as jest.Mock).mockResolvedValue([]);
  expect(await getConnector("GBP")!.isConnected("cla")).toBe(false);
  await expect(getConnector("GBP")!.publish({ clientAccountId: "cla", text: "x", link: "l" })).rejects.toThrow(/No GBP location/);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/lib/blog/__tests__/channels.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`src/lib/blog/channels/types.ts`:
```ts
import type { SocialChannel } from "@prisma/client";

export type ChannelPublishInput = { clientAccountId: string; text: string; link: string; imageUrl?: string | null };

/** One per social network. Add a file + register it in ./index.ts to ship a new channel. */
export interface ChannelConnector {
  channel: SocialChannel;
  isConnected(clientAccountId: string): Promise<boolean>;
  publish(input: ChannelPublishInput): Promise<{ externalId: string; url?: string }>;
}
```

`src/lib/blog/channels/gbp.ts`:
```ts
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { createLocalPost } from "@/lib/gbp/api";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import type { ChannelConnector } from "./types";

// Publishes straight through the GBP API and records only in SocialPost —
// never touches the GBP Posts automation's GbpPost queue.
export const gbpConnector: ChannelConnector = {
  channel: "GBP",
  async isConnected(clientAccountId) {
    if (!isGbpConfigured()) return false;
    return (await getClientGbpLocationNames(clientAccountId)).length > 0;
  },
  async publish({ clientAccountId, text, link, imageUrl }) {
    if (!isGbpConfigured()) throw new Error("GBP is not configured in MagnetOS");
    const [location] = await getClientGbpLocationNames(clientAccountId);
    if (!location) throw new Error("No GBP location linked to this client (Tools → GBP)");
    const name = await createLocalPost(location, {
      summary: text,
      cta: { actionType: "LEARN_MORE", url: link },
      mediaSourceUrl: imageUrl ?? null,
    });
    return { externalId: name };
  },
};
```

`src/lib/blog/channels/index.ts`:
```ts
import type { SocialChannel } from "@prisma/client";
import type { ChannelConnector } from "./types";
import { gbpConnector } from "./gbp";

export type { ChannelConnector, ChannelPublishInput } from "./types";

const CONNECTORS: Partial<Record<SocialChannel, ChannelConnector>> = { GBP: gbpConnector };

/** null = no connector yet → the SocialPost is stored as MANUAL (copy button). */
export function getConnector(channel: SocialChannel): ChannelConnector | null {
  return CONNECTORS[channel] ?? null;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest src/lib/blog/__tests__/channels.test.ts`
Expected: PASS.

---

### Task 8: Publishing

**Files:**
- Create: `src/lib/blog/publish.ts`
- Test: `src/lib/blog/__tests__/publish.test.ts`

**Interfaces:**
- Consumes: `getOrCreateBlogConfig`, `getBlogWpCreds`; `wpUploadMedia`, `wpCreatePost`, `wpDetectSeoPlugin`; `fetchFullImage` (`@/lib/photos/drive`); `driveDirectUrl` (`@/lib/gbp/media`); `getConnector`.
- Produces:
  - `publishBlogPost(id: string, opts: { userId?: string; auto?: boolean }): Promise<{ ok: true; status: "PUBLISHED" | "PARTIAL" | "FAILED" } | { ok: false; error: string }>`
  - `retrySocialPost(socialPostId: string): Promise<{ ok: true } | { ok: false; error: string }>`
  - `rollupStatus(wpOk: boolean, social: { status: SocialPostStatus }[]): "PUBLISHED" | "PARTIAL" | "FAILED"`

- [ ] **Step 1: Write the failing test**

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogPost: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    socialPost: { update: jest.fn().mockResolvedValue({}), findUnique: jest.fn(), findMany: jest.fn() },
  },
}));
jest.mock("@/lib/blog/config", () => ({ getOrCreateBlogConfig: jest.fn(), getBlogWpCreds: jest.fn() }));
jest.mock("@/lib/wordpress/client", () => ({ wpUploadMedia: jest.fn(), wpCreatePost: jest.fn(), wpDetectSeoPlugin: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({ fetchFullImage: jest.fn().mockResolvedValue(Buffer.from("jpg")) }));
jest.mock("@/lib/gbp/media", () => ({ driveDirectUrl: (id: string) => `https://drive/${id}` }));
jest.mock("@/lib/blog/channels", () => ({ getConnector: jest.fn() }));

import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig, getBlogWpCreds } from "@/lib/blog/config";
import { wpUploadMedia, wpCreatePost, wpDetectSeoPlugin } from "@/lib/wordpress/client";
import { getConnector } from "@/lib/blog/channels";
import { publishBlogPost, rollupStatus } from "@/lib/blog/publish";

const db = prisma as unknown as {
  blogPost: { findUnique: jest.Mock; updateMany: jest.Mock; update: jest.Mock };
  socialPost: { update: jest.Mock; findUnique: jest.Mock; findMany: jest.Mock };
};
const gbp = { channel: "GBP", isConnected: jest.fn(), publish: jest.fn() };
const post = {
  id: "b1",
  clientAccountId: "cla",
  title: "T",
  slug: "t",
  html: "<p>x</p>",
  metaDescription: "Meta",
  keyword: "k",
  imageDriveFileId: "img1",
  wpPostId: null,
  wpUrl: null,
  publishedAt: null,
  socialPosts: [
    { id: "s1", channel: "GBP", text: "g", status: "PENDING" },
    { id: "s2", channel: "FACEBOOK", text: "f", status: "MANUAL" },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  db.blogPost.findUnique.mockResolvedValue(post);
  db.blogPost.updateMany.mockResolvedValue({ count: 1 });
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ wpCategoryId: 3 });
  (getBlogWpCreds as jest.Mock).mockReturnValue({ siteUrl: "https://acme.com", username: "u", appPassword: "p" });
  (wpDetectSeoPlugin as jest.Mock).mockResolvedValue("yoast");
  (wpUploadMedia as jest.Mock).mockResolvedValue({ id: 9, url: "https://acme.com/i.jpg" });
  (wpCreatePost as jest.Mock).mockResolvedValue({ id: 42, url: "https://acme.com/t/", metaSet: true });
  (getConnector as jest.Mock).mockImplementation((c: string) => (c === "GBP" ? gbp : null));
  gbp.publish.mockResolvedValue({ externalId: "gbp/1" });
});

const finalData = () => db.blogPost.update.mock.calls.at(-1)[0].data;

it("rollupStatus", () => {
  expect(rollupStatus(false, [])).toBe("FAILED");
  expect(rollupStatus(true, [{ status: "PUBLISHED" }, { status: "MANUAL" }])).toBe("PUBLISHED");
  expect(rollupStatus(true, [{ status: "FAILED" }])).toBe("PARTIAL");
});

it("publishes WordPress then GBP, leaves manual channels alone", async () => {
  expect(await publishBlogPost("b1", { userId: "u1" })).toEqual({ ok: true, status: "PUBLISHED" });
  expect(wpCreatePost).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ slug: "t", categoryId: 3, featuredMediaId: 9, seo: "yoast" }));
  // wpPostId persisted before channels
  expect(db.blogPost.update.mock.calls[0][0].data).toEqual(expect.objectContaining({ wpPostId: 42, wpUrl: "https://acme.com/t/" }));
  expect(gbp.publish).toHaveBeenCalledWith({ clientAccountId: "cla", text: "g", link: "https://acme.com/t/", imageUrl: "https://drive/img1" });
  expect(db.socialPost.update).toHaveBeenCalledWith({
    where: { id: "s1" },
    data: expect.objectContaining({ status: "PUBLISHED", externalId: "gbp/1", error: null }),
  });
  expect(db.socialPost.update).toHaveBeenCalledTimes(1);
  expect(finalData()).toEqual(expect.objectContaining({ status: "PUBLISHED", approvedById: "u1" }));
});

it("skips WordPress creation when wpPostId already exists (retry)", async () => {
  db.blogPost.findUnique.mockResolvedValue({ ...post, wpPostId: 42, wpUrl: "https://acme.com/t/" });
  await publishBlogPost("b1", {});
  expect(wpCreatePost).not.toHaveBeenCalled();
  expect(gbp.publish).toHaveBeenCalled();
});

it("WordPress failure → FAILED and no social attempts", async () => {
  (wpCreatePost as jest.Mock).mockRejectedValue(new Error("WordPress 401: bad creds"));
  expect(await publishBlogPost("b1", {})).toEqual({ ok: true, status: "FAILED" });
  expect(gbp.publish).not.toHaveBeenCalled();
  expect(finalData()).toEqual(expect.objectContaining({ status: "FAILED", error: "WordPress 401: bad creds" }));
});

it("a failing channel makes it PARTIAL", async () => {
  gbp.publish.mockRejectedValue(new Error("token expired"));
  expect(await publishBlogPost("b1", {})).toEqual({ ok: true, status: "PARTIAL" });
  expect(db.socialPost.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { status: "FAILED", error: "token expired" } });
});

it("warns when the SEO meta didn't stick, and publishes without an image if the upload fails", async () => {
  (wpCreatePost as jest.Mock).mockResolvedValue({ id: 42, url: "https://acme.com/t/", metaSet: false });
  (wpUploadMedia as jest.Mock).mockRejectedValue(new Error("too big"));
  await publishBlogPost("b1", {});
  expect(wpCreatePost).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ featuredMediaId: null }));
  expect(finalData().warning).toMatch(/meta description/i);
  expect(finalData().warning).toMatch(/image/i);
});

it("refuses a concurrent publish", async () => {
  db.blogPost.updateMany.mockResolvedValue({ count: 0 });
  expect(await publishBlogPost("b1", {})).toEqual({ ok: false, error: "Post is already being published or is not publishable" });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/lib/blog/__tests__/publish.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/lib/blog/publish.ts`**

```ts
import type { Prisma, SocialPostStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig, getBlogWpCreds } from "@/lib/blog/config";
import { wpUploadMedia, wpCreatePost, wpDetectSeoPlugin } from "@/lib/wordpress/client";
import { fetchFullImage } from "@/lib/photos/drive";
import { driveDirectUrl } from "@/lib/gbp/media";
import { getConnector } from "@/lib/blog/channels";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function rollupStatus(wpOk: boolean, social: { status: SocialPostStatus }[]): "PUBLISHED" | "PARTIAL" | "FAILED" {
  if (!wpOk) return "FAILED";
  return social.some((s) => s.status === "FAILED") ? "PARTIAL" : "PUBLISHED";
}

async function publishChannel(
  s: { id: string; channel: Parameters<typeof getConnector>[0]; text: string },
  ctx: { clientAccountId: string; link: string; imageUrl: string | null }
): Promise<SocialPostStatus> {
  const connector = getConnector(s.channel);
  if (!connector) return "MANUAL";
  try {
    const r = await connector.publish({ clientAccountId: ctx.clientAccountId, text: s.text, link: ctx.link, imageUrl: ctx.imageUrl });
    await prisma.socialPost.update({
      where: { id: s.id },
      data: { status: "PUBLISHED", externalId: r.externalId, url: r.url ?? null, error: null, publishedAt: new Date() },
    });
    return "PUBLISHED";
  } catch (e) {
    await prisma.socialPost.update({ where: { id: s.id }, data: { status: "FAILED", error: msg(e) } });
    return "FAILED";
  }
}

/**
 * WordPress first (the social posts need the live link), then each channel with
 * a connector. Atomic PUBLISHING claim so Approve + auto-publish can't double
 * post. wpPostId is saved the moment WordPress answers, so a retry never
 * creates a second post. Channels already PUBLISHED / MANUAL / SKIPPED are left alone.
 */
export async function publishBlogPost(
  id: string,
  opts: { userId?: string; auto?: boolean }
): Promise<{ ok: true; status: "PUBLISHED" | "PARTIAL" | "FAILED" } | { ok: false; error: string }> {
  const post = await prisma.blogPost.findUnique({ where: { id }, include: { socialPosts: true } });
  if (!post) return { ok: false, error: "Post not found" };

  const claim = await prisma.blogPost.updateMany({
    where: { id, status: { in: ["PENDING_APPROVAL", "PARTIAL", "FAILED"] } },
    data: { status: "PUBLISHING" },
  });
  if (claim.count !== 1) return { ok: false, error: "Post is already being published or is not publishable" };

  const config = await getOrCreateBlogConfig(post.clientAccountId);
  const creds = getBlogWpCreds(config);
  const warnings: string[] = [];
  const data: Prisma.BlogPostUpdateInput = {};
  let wpUrl = post.wpUrl;

  if (!post.wpPostId) {
    try {
      if (!creds) throw new Error("WordPress is not set up for this client (Blog settings)");
      let featuredMediaId: number | null = null;
      if (post.imageDriveFileId) {
        try {
          const bytes = await fetchFullImage(post.imageDriveFileId);
          featuredMediaId = (
            await wpUploadMedia(creds, bytes, `${post.slug}.jpg`, { altText: post.title, caption: "", title: post.title })
          ).id;
        } catch (e) {
          warnings.push(`Featured image not uploaded (${msg(e)})`);
        }
      }
      const seo = await wpDetectSeoPlugin(creds).catch(() => null);
      const wp = await wpCreatePost(creds, {
        title: post.title,
        slug: post.slug,
        html: post.html,
        excerpt: post.metaDescription,
        categoryId: config.wpCategoryId,
        featuredMediaId,
        seo,
      });
      if (!wp.metaSet) warnings.push("Meta description not set in the SEO plugin, add it in WordPress");
      wpUrl = wp.url;
      await prisma.blogPost.update({ where: { id }, data: { wpPostId: wp.id, wpUrl: wp.url, error: null } });
    } catch (e) {
      await prisma.blogPost.update({
        where: { id },
        data: { status: "FAILED", error: msg(e), ...(warnings.length ? { warning: warnings.join("; ") } : {}) },
      });
      return { ok: true, status: "FAILED" };
    }
  }

  const imageUrl = post.imageDriveFileId ? driveDirectUrl(post.imageDriveFileId) : null;
  const finals: { status: SocialPostStatus }[] = [];
  for (const s of post.socialPosts) {
    if (s.status === "PUBLISHED" || s.status === "MANUAL" || s.status === "SKIPPED") {
      finals.push({ status: s.status });
      continue;
    }
    finals.push({ status: await publishChannel(s, { clientAccountId: post.clientAccountId, link: wpUrl!, imageUrl }) });
  }

  const status = rollupStatus(true, finals);
  if (warnings.length) data.warning = warnings.join("; ");
  await prisma.blogPost.update({
    where: { id },
    data: {
      ...data,
      status,
      publishedAt: post.publishedAt ?? new Date(),
      ...(opts.userId ? { approvedById: opts.userId } : {}),
      ...(opts.auto ? { autoPublished: true } : {}),
    },
  });
  return { ok: true, status };
}

/** Re-run one failed channel of an already-live post, then re-roll the post status. */
export async function retrySocialPost(socialPostId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const s = await prisma.socialPost.findUnique({ where: { id: socialPostId }, include: { blogPost: true } });
  if (!s) return { ok: false, error: "Not found" };
  if (s.status !== "FAILED") return { ok: false, error: "Only failed channels can be retried" };
  if (!s.blogPost.wpUrl) return { ok: false, error: "Publish the blog post first" };
  await publishChannel(s, {
    clientAccountId: s.blogPost.clientAccountId,
    link: s.blogPost.wpUrl,
    imageUrl: s.blogPost.imageDriveFileId ? driveDirectUrl(s.blogPost.imageDriveFileId) : null,
  });
  const all = await prisma.socialPost.findMany({ where: { blogPostId: s.blogPostId }, select: { status: true } });
  await prisma.blogPost.update({ where: { id: s.blogPostId }, data: { status: rollupStatus(true, all) } });
  return { ok: true };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest src/lib/blog/__tests__/publish.test.ts`
Expected: PASS.

---

### Task 9: Submit (claim, image, rows, auto-publish)

**Files:**
- Create: `src/lib/blog/submit.ts`
- Test: `src/lib/blog/__tests__/submit.test.ts`

**Interfaces:**
- Consumes: `buildBlogContext` (Task 5), `validateDraft`, `BlogSubmitError` (Task 6), `advanceDue` (Task 2), `getConnector` (Task 7), `publishBlogPost` (Task 8), `wpSlugTaken` (Task 3), `getBlogWpCreds`, `getOrCreateBlogConfig`; image gen: `generateImage` (`@/lib/agents/image-gen`), `uploadGeneratedImageToDrive` (`@/lib/agents/image-gen/drive-storage`).
- Produces:
  - `type BlogSubmitInput = SubmitDraft & { clientAccountId: string; topicId?: string | null; image: { driveFileId: string } | { generate: string } | null }`
  - `submitBlogPost(input: BlogSubmitInput, now = new Date()): Promise<{ headline: string; blogPostId: string; status: string }>`

- [ ] **Step 1: Write the failing test**

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogAutomationConfig: { updateMany: jest.fn(), update: jest.fn() },
    blogPost: { create: jest.fn(), findFirst: jest.fn() },
    blogTopic: { updateMany: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
    systemSettings: { upsert: jest.fn() },
  },
}));
jest.mock("@/lib/blog/context", () => ({ buildBlogContext: jest.fn() }));
jest.mock("@/lib/blog/config", () => ({
  ...jest.requireActual("@/lib/blog/config"),
  getOrCreateBlogConfig: jest.fn(),
  getBlogWpCreds: jest.fn(() => ({ siteUrl: "https://acme.com", username: "u", appPassword: "p" })),
}));
jest.mock("@/lib/wordpress/client", () => ({ wpSlugTaken: jest.fn() }));
jest.mock("@/lib/blog/publish", () => ({ publishBlogPost: jest.fn() }));
jest.mock("@/lib/agents/image-gen", () => ({ generateImage: jest.fn() }));
jest.mock("@/lib/agents/image-gen/drive-storage", () => ({ uploadGeneratedImageToDrive: jest.fn() }));

import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { getOrCreateBlogConfig } from "@/lib/blog/config";
import { wpSlugTaken } from "@/lib/wordpress/client";
import { publishBlogPost } from "@/lib/blog/publish";
import { generateImage } from "@/lib/agents/image-gen";
import { uploadGeneratedImageToDrive } from "@/lib/agents/image-gen/drive-storage";
import { submitBlogPost } from "@/lib/blog/submit";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const now = new Date("2026-10-05T18:00:00Z");
const para = (n: number) => `<p>${Array.from({ length: n }, (_, i) => `w${i}`).join(" ")}</p>`;
const input = {
  clientAccountId: "cla",
  topicId: "t1",
  keyword: "ac repair tampa",
  title: "AC Repair in Tampa",
  slug: "ac-repair-tampa",
  metaDescription: "Is your AC blowing warm air in Tampa? Five signs you need repair and what to do next.",
  html: `<h2>A</h2>${para(450)}<p><a href="https://acme.com/a/">a</a> <a href="https://acme.com/b/">b</a></p><h2>B</h2>${para(400)}`,
  social: { GBP: "New post" },
  image: { driveFileId: "f1" },
};
const ctx = {
  blocked: null,
  domain: "acme.com",
  autoPublish: false,
  topic: { source: "QUEUED", id: "t1", topic: "AC repair signs", keyword: null, notes: null },
  photos: [{ driveFileId: "f1", name: "x.jpg" }],
  channels: [{ channel: "GBP", maxChars: 1500 }],
};

beforeEach(() => {
  jest.clearAllMocks();
  (buildBlogContext as jest.Mock).mockResolvedValue(ctx);
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ id: "c1", cadence: "MONTHLY", nextDueAt: null });
  db.blogAutomationConfig.updateMany.mockResolvedValue({ count: 1 });
  db.blogPost.findFirst.mockResolvedValue(null);
  (wpSlugTaken as jest.Mock).mockResolvedValue(false);
  db.blogPost.create.mockResolvedValue({ id: "b1" });
});

it("claims the due period, stores the post + channels, marks the topic used", async () => {
  const out = await submitBlogPost(input, now);
  expect(db.blogAutomationConfig.updateMany).toHaveBeenCalledWith({
    where: { id: "c1", OR: [{ nextDueAt: null }, { nextDueAt: { lte: now } }] },
    data: { nextDueAt: new Date("2026-11-05T06:00:00.000Z") },
  });
  const created = db.blogPost.create.mock.calls[0][0].data;
  expect(created).toEqual(
    expect.objectContaining({
      clientAccountId: "cla",
      topicId: "t1",
      topicSource: "QUEUED",
      topic: "AC repair signs",
      imageSource: "PHOTO",
      imageDriveFileId: "f1",
      socialPosts: { create: [{ channel: "GBP", text: "New post", status: "PENDING" }] },
    })
  );
  expect(db.blogTopic.updateMany).toHaveBeenCalledWith({ where: { id: "t1", clientAccountId: "cla" }, data: { status: "USED" } });
  expect(publishBlogPost).not.toHaveBeenCalled();
  expect(out.headline).toMatch(/awaiting approval/);
});

it("second submit in the same period is NOT_DUE", async () => {
  db.blogAutomationConfig.updateMany.mockResolvedValue({ count: 0 });
  await expect(submitBlogPost(input, now)).rejects.toThrow(/NOT_DUE/);
  expect(db.blogPost.create).not.toHaveBeenCalled();
});

it("validation errors don't consume the due period", async () => {
  await expect(submitBlogPost({ ...input, title: "" }, now)).rejects.toThrow(/title/);
  expect(db.blogAutomationConfig.updateMany).not.toHaveBeenCalled();
});

it("rejects a photo that isn't in the client's folder", async () => {
  await expect(submitBlogPost({ ...input, image: { driveFileId: "nope" } }, now)).rejects.toThrow(/photo/);
});

it("makes the slug unique", async () => {
  (wpSlugTaken as jest.Mock).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await submitBlogPost(input, now);
  expect(db.blogPost.create.mock.calls[0][0].data.slug).toBe("ac-repair-tampa-2");
});

it("restores the due date when storing fails", async () => {
  db.blogPost.create.mockRejectedValue(new Error("db down"));
  await expect(submitBlogPost(input, now)).rejects.toThrow("db down");
  expect(db.blogAutomationConfig.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { nextDueAt: null } });
});

it("auto-publishes when the client allows it", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValue({ ...ctx, autoPublish: true });
  (publishBlogPost as jest.Mock).mockResolvedValue({ ok: true, status: "PUBLISHED" });
  const out = await submitBlogPost(input, now);
  expect(publishBlogPost).toHaveBeenCalledWith("b1", { auto: true });
  expect(out.status).toBe("PUBLISHED");
});

it("generates an AI image when asked, and continues without one if that fails", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ project: { id: "p1" } });
  db.systemSettings.upsert.mockResolvedValue({ defaultImageProvider: "GOOGLE", defaultImageModel: "m" });
  (generateImage as jest.Mock).mockRejectedValue(new Error("quota"));
  await submitBlogPost({ ...input, image: { generate: "a technician fixing an AC unit" } }, now);
  const data = db.blogPost.create.mock.calls[0][0].data;
  expect(data.imageSource).toBeNull();
  expect(data.warning).toMatch(/image/i);
  expect(uploadGeneratedImageToDrive).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/lib/blog/__tests__/submit.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/lib/blog/submit.ts`**

```ts
import type { SocialChannel } from "@prisma/client";
import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { validateDraft, BlogSubmitError, type SubmitDraft } from "@/lib/blog/validate";
import { advanceDue, getOrCreateBlogConfig, getBlogWpCreds } from "@/lib/blog/config";
import { getConnector } from "@/lib/blog/channels";
import { publishBlogPost } from "@/lib/blog/publish";
import { wpSlugTaken } from "@/lib/wordpress/client";
import { generateImage } from "@/lib/agents/image-gen";
import { uploadGeneratedImageToDrive } from "@/lib/agents/image-gen/drive-storage";

export type BlogSubmitInput = SubmitDraft & {
  clientAccountId: string;
  topicId?: string | null;
  image: { driveFileId: string } | { generate: string } | null;
};

const GRACE_HOURS = 12; // weekly cron + grace → a due date never slips a whole period
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function uniqueSlug(clientAccountId: string, base: string, isTaken: (s: string) => Promise<boolean>): Promise<string> {
  for (let i = 1; i <= 20; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const ours = await prisma.blogPost.findFirst({ where: { clientAccountId, slug, status: { not: "REJECTED" } }, select: { id: true } });
    if (!ours && !(await isTaken(slug))) return slug;
  }
  throw new BlogSubmitError(`Couldn't find a free slug for "${base}"`);
}

async function generateFeatured(clientAccountId: string, prompt: string, slug: string): Promise<string> {
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { project: { select: { id: true } } } });
  if (!client?.project) throw new Error("No project linked to this client for AI images");
  const settings = await prisma.systemSettings.upsert({
    where: { id: "singleton" },
    update: {},
    create: { id: "singleton" },
    select: { defaultImageProvider: true, defaultImageModel: true },
  });
  const img = await generateImage({
    provider: settings.defaultImageProvider,
    model: settings.defaultImageModel,
    request: { prompt, aspectRatio: "16:9" },
  });
  const up = await uploadGeneratedImageToDrive({ projectId: client.project.id, bytes: img.bytes, mimeType: img.mimeType, filename: `${slug}.png` });
  return up.fileId;
}

/**
 * Store one run's blog post. Order: build context → validate (nothing consumed
 * yet) → claim the due period atomically → slug + image → rows → auto-publish.
 * If storing fails after the claim, the due date is restored.
 */
export async function submitBlogPost(input: BlogSubmitInput, now = new Date()) {
  const ctx = await buildBlogContext(input.clientAccountId, now);
  if (ctx.blocked) throw new BlogSubmitError(ctx.blocked);
  const channels = ctx.channels.map((c) => c.channel);
  const v = validateDraft(input, { domain: ctx.domain!, channels });

  if (input.image && "driveFileId" in input.image && !ctx.photos.some((p) => p.driveFileId === (input.image as { driveFileId: string }).driveFileId))
    throw new BlogSubmitError("image.driveFileId is not one of this client's photos (use one from blog_run_context, or { generate })");

  const queued = ctx.topic.source === "QUEUED" ? ctx.topic : null;
  if (input.topicId && (!queued || queued.id !== input.topicId))
    throw new BlogSubmitError("topicId doesn't match the queued topic from blog_run_context");

  const config = await getOrCreateBlogConfig(input.clientAccountId);
  const claim = await prisma.blogAutomationConfig.updateMany({
    where: { id: config.id, OR: [{ nextDueAt: null }, { nextDueAt: { lte: now } }] },
    data: { nextDueAt: advanceDue(now, config.cadence, { graceHours: GRACE_HOURS }) },
  });
  if (claim.count !== 1) throw new BlogSubmitError("NOT_DUE: a post was already submitted for this period");

  let blogPostId: string;
  let warning: string | null = null;
  try {
    const creds = getBlogWpCreds(config);
    const slug = await uniqueSlug(input.clientAccountId, v.slug, (s) => (creds ? wpSlugTaken(creds, s) : Promise.resolve(false)));

    let imageSource: "PHOTO" | "AI" | null = null;
    let imageDriveFileId: string | null = null;
    let imagePrompt: string | null = null;
    if (input.image && "driveFileId" in input.image) {
      imageSource = "PHOTO";
      imageDriveFileId = input.image.driveFileId;
    } else if (input.image && "generate" in input.image) {
      imagePrompt = input.image.generate;
      try {
        imageDriveFileId = await generateFeatured(input.clientAccountId, imagePrompt, slug);
        imageSource = "AI";
      } catch (e) {
        warning = `No featured image (AI image failed: ${msg(e)})`;
      }
    }

    const socialCreate = channels.map((channel: SocialChannel) => ({
      channel,
      text: v.social[channel]!,
      status: getConnector(channel) ? ("PENDING" as const) : ("MANUAL" as const),
    }));

    const row = await prisma.blogPost.create({
      data: {
        clientAccountId: input.clientAccountId,
        topicId: queued?.id ?? null,
        topicSource: queued ? "QUEUED" : "AGENT",
        topic: queued?.topic ?? v.keyword,
        keyword: v.keyword,
        title: v.title,
        slug,
        metaDescription: v.metaDescription,
        html: v.html,
        imageSource,
        imageDriveFileId,
        imagePrompt,
        warning,
        socialPosts: { create: socialCreate },
      },
    });
    blogPostId = row.id;
    if (queued) await prisma.blogTopic.updateMany({ where: { id: queued.id, clientAccountId: input.clientAccountId }, data: { status: "USED" } });
  } catch (e) {
    await prisma.blogAutomationConfig.update({ where: { id: config.id }, data: { nextDueAt: config.nextDueAt } });
    throw e;
  }

  let status = "PENDING_APPROVAL";
  if (ctx.autoPublish) {
    const r = await publishBlogPost(blogPostId, { auto: true });
    status = r.ok ? r.status : "PENDING_APPROVAL";
  }
  const mode = ctx.autoPublish ? `auto-published (${status})` : "awaiting approval";
  return { headline: `OK, "${v.title}" ${mode}${warning ? `, warning: ${warning}` : ""}`, blogPostId, status };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest src/lib/blog/__tests__/submit.test.ts`
Expected: PASS.

---

### Task 10: MCP tools, registration, docs wiring, Discord key

**Files:**
- Create: `src/lib/blog/mcp-tools.ts`
- Modify: `src/app/api/mcp/route.ts`, `src/components/admin/api-docs-content.tsx`, `src/lib/notifications/discord.ts`, `MM-Task-Tracker.md`
- Test: `src/lib/blog/__tests__/mcp-tools.test.ts`

**Interfaces:**
- Consumes: `buildBlogContext`, `submitBlogPost`, `BlogSubmitError`.
- Produces: `registerBlogTools(server: McpServer)`; Discord key `"blog-syndication"`.

- [ ] **Step 1: Write the failing test**

```ts
jest.mock("@/lib/blog/context", () => ({ buildBlogContext: jest.fn() }));
jest.mock("@/lib/blog/submit", () => ({ submitBlogPost: jest.fn() }));

import { buildBlogContext } from "@/lib/blog/context";
import { submitBlogPost } from "@/lib/blog/submit";
import { registerBlogTools } from "@/lib/blog/mcp-tools";

type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;
const tools: Record<string, Handler> = {};
const server = { tool: (name: string, _d: string, _s: unknown, h: Handler) => (tools[name] = h) };
registerBlogTools(server as never);

it("registers both tools", () => {
  expect(Object.keys(tools).sort()).toEqual(["blog_run_context", "blog_submit"]);
});

it("blog_run_context returns the context JSON", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValue({ blocked: "NOT_DUE" });
  const r = await tools.blog_run_context({ clientAccountId: "cla" });
  expect(JSON.parse(r.content[0].text)).toEqual({ blocked: "NOT_DUE" });
});

it("blog_submit maps errors to isError", async () => {
  (submitBlogPost as jest.Mock).mockRejectedValue(new Error("title must be 1-60 characters"));
  const r = await tools.blog_submit({ clientAccountId: "cla" });
  expect(r.isError).toBe(true);
  expect(r.content[0].text).toMatch(/title/);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/lib/blog/__tests__/mcp-tools.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/lib/blog/mcp-tools.ts`**

```ts
// Blog & Social MCP tools — the sidecar agent writes; MagnetOS validates,
// stores and publishes (WordPress + channel connectors).

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildBlogContext } from "@/lib/blog/context";
import { submitBlogPost } from "@/lib/blog/submit";

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const err = (message: string) => ({ content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true });
const errOf = (e: unknown) => err(e instanceof Error ? e.message : String(e));
const CLIENT = z.string().describe("ClientAccount id (the run's clientAccountId)");
const CHANNEL_TEXT = z.string().optional();

/** Registers the `blog_*` tools. Called once from `buildServer()` in `src/app/api/mcp/route.ts`. */
export function registerBlogTools(server: McpServer) {
  server.tool(
    "blog_run_context",
    "Blog & Social: the client's site, services, areas, the topic (queued by the team, or keyword suggestions), recent posts to avoid repeating and to link to, photos you can use, and the social channels to write for. 'blocked' = NOT_DUE (stop) or a setup problem.",
    { clientAccountId: CLIENT },
    async ({ clientAccountId }) => {
      try {
        return ok(await buildBlogContext(clientAccountId));
      } catch (e) {
        return errOf(e);
      }
    }
  );

  server.tool(
    "blog_submit",
    "Blog & Social: submit this run's blog post once. MagnetOS validates it (fix and resubmit on error), stores it, and publishes it to WordPress + the social channels now or after approval. Returns the headline.",
    {
      clientAccountId: CLIENT,
      topicId: z.string().nullable().optional().describe("The queued topic's id, when the context gave one"),
      keyword: z.string(),
      title: z.string().describe("≤ 60 characters"),
      slug: z.string(),
      metaDescription: z.string().describe("50-155 characters"),
      html: z.string().describe("800-1500 words; <h2>/<h3>/<p>/<ul>/<ol>/<li>/<strong>/<em>/<a>/<blockquote> only; ≥ 2 links to the client's own site"),
      image: z
        .union([z.object({ driveFileId: z.string() }), z.object({ generate: z.string().describe("Image prompt, no text in the image") })])
        .nullable(),
      social: z.object({
        GBP: CHANNEL_TEXT,
        FACEBOOK: CHANNEL_TEXT,
        INSTAGRAM: CHANNEL_TEXT,
        LINKEDIN: CHANNEL_TEXT,
        X: CHANNEL_TEXT,
        PINTEREST: CHANNEL_TEXT,
      }),
    },
    async (args) => {
      try {
        return ok(await submitBlogPost(args as Parameters<typeof submitBlogPost>[0]));
      } catch (e) {
        return errOf(e);
      }
    }
  );
}
```

- [ ] **Step 4: Wire it up**

`src/app/api/mcp/route.ts` — add import next to `registerPhotoTools`:
```ts
import { registerBlogTools } from "@/lib/blog/mcp-tools";
```
and after `registerPhotoTools(server);`:
```ts
  // ── Blog & Social automation ──────────────────────────────────────────────
  // The sidecar agent writes; MagnetOS validates, stores and publishes.
  // See src/lib/blog/mcp-tools.ts.
  registerBlogTools(server);
```

`src/components/admin/api-docs-content.tsx` — after the "Photo Optimization (automation)" category add:
```tsx
              { category: "Blog & Social (automation)", tools: [
                ["blog_run_context", "R", "Client site, services, topic (queued or suggested), recent posts, photos, channels"],
                ["blog_submit", "W", "Submit the blog post + channel texts. MagnetOS validates, stores, publishes or queues"],
              ]},
```
If the file shows a total MCP tool count (search for `tools` near the category grid), add 2 to it; if the count is derived from the array, nothing to change.

`src/lib/notifications/discord.ts` — extend the union and map:
```ts
  | "photo-optimization"
  | "blog-syndication";
```
```ts
  "blog-syndication": "DISCORD_WEBHOOK_BLOG_SYNDICATION",
```

`MM-Task-Tracker.md` — in the MCP tools section, add `blog_run_context` and `blog_submit` rows mirroring the `photo_*` rows (same one-line descriptions as above).

- [ ] **Step 5: Run tests + typecheck**

Run: `npx jest src/lib/blog && npx tsc --noEmit`
Expected: PASS, no type errors.

---

### Task 11: Server actions

**Files:**
- Create: `src/actions/blog.ts`
- Test: `src/actions/__tests__/blog.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 3, 8.
- Produces (all `requireAdminOrManager()`):
  - `getBlogSettings(clientAccountId)` → `{ cadence, autoPublish, channels, wpSiteUrl, wpUsername, hasWpPassword, wpCategoryId, nextDueAt, topics: {id, topic, keyword, notes, position}[] }`
  - `updateBlogSettings(clientAccountId, input: BlogConfigInput): Promise<ActionResult>`
  - `testBlogWordPress(clientAccountId, draft?: { url?: string; user?: string; password?: string }): Promise<{ ok: true; user: string; categories: {id; name}[] } | { ok: false; error: string }>`
  - `addBlogTopic(clientAccountId, input: { topic: string; keyword?: string; notes?: string }): Promise<ActionResult>`
  - `moveBlogTopic(topicId, direction: "up" | "down"): Promise<ActionResult>`
  - `deleteBlogTopic(topicId): Promise<ActionResult>`
  - `listBlogPosts(filter: { clientAccountId?: string; status?: BlogPostStatus })` → rows incl. `clientAccount.businessName` + `socialPosts` (newest first, 300)
  - `getBlogPost(id)` → full row incl. `socialPosts`
  - `updateBlogDraft(id, patch: { title?; metaDescription?; social?: Partial<Record<SocialChannel, string>> }): Promise<ActionResult>` — only while `PENDING_APPROVAL`; re-validates lengths via `CHANNEL_LIMITS` / `BLOG_LIMITS`
  - `approveBlogPost(id)` → `publishBlogPost(id, { userId })`
  - `rejectBlogPost(id, note: string)` → status `REJECTED`, note; if `topicId`, set that topic back to `QUEUED`
  - `retryBlogSocial(socialPostId)` → `retrySocialPost`
  - `listBlogClients()` → enrolled clients of the `blog-social` automation `{ id, businessName }[]` (for the filter)
  - `type ActionResult = { ok: true } | { ok: false; error: string }`

- [ ] **Step 1: Write the failing test** (key behaviors only)

```ts
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: "u1", role: "ADMIN" }) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogPost: { findUnique: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    blogTopic: { update: jest.fn().mockResolvedValue({}), aggregate: jest.fn(), create: jest.fn() },
    socialPost: { update: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
  },
}));
jest.mock("@/lib/blog/publish", () => ({ publishBlogPost: jest.fn(), retrySocialPost: jest.fn() }));

import prisma from "@/lib/prisma";
import { publishBlogPost } from "@/lib/blog/publish";
import { approveBlogPost, rejectBlogPost, updateBlogDraft, addBlogTopic } from "@/actions/blog";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => jest.clearAllMocks());

it("approve publishes as the current user", async () => {
  (publishBlogPost as jest.Mock).mockResolvedValue({ ok: true, status: "PUBLISHED" });
  expect(await approveBlogPost("b1")).toEqual({ ok: true, status: "PUBLISHED" });
  expect(publishBlogPost).toHaveBeenCalledWith("b1", { userId: "u1" });
});

it("reject re-queues a queued topic", async () => {
  db.blogPost.findUnique.mockResolvedValue({ id: "b1", status: "PENDING_APPROVAL", topicId: "t1" });
  expect(await rejectBlogPost("b1", "too generic")).toEqual({ ok: true });
  expect(db.blogPost.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: { status: "REJECTED", note: "too generic", approvedById: "u1" } });
  expect(db.blogTopic.update).toHaveBeenCalledWith({ where: { id: "t1" }, data: { status: "QUEUED" } });
});

it("draft edits are only allowed before publishing and respect limits", async () => {
  db.blogPost.findUnique.mockResolvedValue({ id: "b1", status: "PUBLISHED", socialPosts: [] });
  expect(await updateBlogDraft("b1", { title: "New" })).toEqual({ ok: false, error: "Only posts awaiting approval can be edited" });
  db.blogPost.findUnique.mockResolvedValue({ id: "b1", status: "PENDING_APPROVAL", socialPosts: [{ id: "s1", channel: "X" }] });
  expect(await updateBlogDraft("b1", { social: { X: "x".repeat(281) } })).toEqual({ ok: false, error: "X text must be at most 280 characters" });
  expect(await updateBlogDraft("b1", { title: "Fresh title", social: { X: "short" } })).toEqual({ ok: true });
  expect(db.socialPost.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { text: "short" } });
});

it("addBlogTopic appends at the end of the queue", async () => {
  db.blogTopic.aggregate.mockResolvedValue({ _max: { position: 4 } });
  await addBlogTopic("cla", { topic: " Spring tune-ups ", keyword: "ac tune up" });
  expect(db.blogTopic.create).toHaveBeenCalledWith({
    data: { clientAccountId: "cla", topic: "Spring tune-ups", keyword: "ac tune up", notes: null, position: 5, createdById: "u1" },
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/actions/__tests__/blog.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/actions/blog.ts`**

```ts
"use server";

import { revalidatePath } from "next/cache";
import type { BlogPostStatus, SocialChannel } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getOrCreateBlogConfig, buildBlogConfigPatch, getBlogWpCreds, BlogConfigError, type BlogConfigInput } from "@/lib/blog/config";
import { publishBlogPost, retrySocialPost } from "@/lib/blog/publish";
import { wpTestConnection, wpListCategories } from "@/lib/wordpress/client";
import { BLOG_AUTOMATION_KEY, BLOG_LIMITS, CHANNEL_LIMITS } from "@/lib/blog/constants";

type ActionResult = { ok: true } | { ok: false; error: string };
const CONTENT_PATH = "/tools/content";
const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").trim();
const fail = (e: unknown): ActionResult => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

export async function getBlogSettings(clientAccountId: string) {
  await requireAdminOrManager();
  const [c, topics] = await Promise.all([
    getOrCreateBlogConfig(clientAccountId),
    prisma.blogTopic.findMany({
      where: { clientAccountId, status: "QUEUED" },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: { id: true, topic: true, keyword: true, notes: true, position: true },
    }),
  ]);
  return {
    cadence: c.cadence,
    autoPublish: c.autoPublish,
    channels: c.channels,
    wpSiteUrl: c.wpSiteUrl,
    wpUsername: c.wpUsername,
    hasWpPassword: !!c.wpAppPasswordEnc,
    wpCategoryId: c.wpCategoryId,
    nextDueAt: c.nextDueAt,
    topics,
  };
}

export async function updateBlogSettings(clientAccountId: string, input: BlogConfigInput): Promise<ActionResult> {
  await requireAdminOrManager();
  try {
    await getOrCreateBlogConfig(clientAccountId);
    await prisma.blogAutomationConfig.update({ where: { clientAccountId }, data: buildBlogConfigPatch(input) });
    return { ok: true };
  } catch (e) {
    if (e instanceof BlogConfigError) return { ok: false, error: e.message };
    return fail(e);
  }
}

export async function testBlogWordPress(
  clientAccountId: string,
  draft: { url?: string; user?: string; password?: string } = {}
): Promise<{ ok: true; user: string; categories: { id: number; name: string }[] } | { ok: false; error: string }> {
  await requireAdminOrManager();
  const saved = getBlogWpCreds(await getOrCreateBlogConfig(clientAccountId));
  const creds = {
    siteUrl: (draft.url?.trim().replace(/\/+$/, "") || saved?.siteUrl) ?? "",
    username: draft.user?.trim() || saved?.username || "",
    appPassword: draft.password?.trim() || saved?.appPassword || "",
  };
  if (!creds.siteUrl || !creds.username || !creds.appPassword) return { ok: false, error: "Enter the site URL, username and app password" };
  const t = await wpTestConnection(creds);
  if (!t.ok) return t;
  const categories = await wpListCategories(creds).catch(() => []);
  return { ok: true, user: t.user, categories };
}

export async function addBlogTopic(
  clientAccountId: string,
  input: { topic: string; keyword?: string; notes?: string }
): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const topic = clean(input.topic);
  if (!topic) return { ok: false, error: "Enter a topic" };
  const agg = await prisma.blogTopic.aggregate({ where: { clientAccountId, status: "QUEUED" }, _max: { position: true } });
  await prisma.blogTopic.create({
    data: {
      clientAccountId,
      topic,
      keyword: input.keyword?.trim() || null,
      notes: input.notes?.trim() || null,
      position: (agg._max.position ?? 0) + 1,
      createdById: userId,
    },
  });
  return { ok: true };
}

export async function moveBlogTopic(topicId: string, direction: "up" | "down"): Promise<ActionResult> {
  await requireAdminOrManager();
  const t = await prisma.blogTopic.findUnique({ where: { id: topicId } });
  if (!t) return { ok: false, error: "Topic not found" };
  const neighbor = await prisma.blogTopic.findFirst({
    where: {
      clientAccountId: t.clientAccountId,
      status: "QUEUED",
      position: direction === "up" ? { lt: t.position } : { gt: t.position },
    },
    orderBy: { position: direction === "up" ? "desc" : "asc" },
  });
  if (!neighbor) return { ok: true };
  await prisma.$transaction([
    prisma.blogTopic.update({ where: { id: t.id }, data: { position: neighbor.position } }),
    prisma.blogTopic.update({ where: { id: neighbor.id }, data: { position: t.position } }),
  ]);
  return { ok: true };
}

export async function deleteBlogTopic(topicId: string): Promise<ActionResult> {
  await requireAdminOrManager();
  await prisma.blogTopic.deleteMany({ where: { id: topicId, status: "QUEUED" } });
  return { ok: true };
}

export async function listBlogPosts(filter: { clientAccountId?: string; status?: BlogPostStatus } = {}) {
  await requireAdminOrManager();
  return prisma.blogPost.findMany({
    where: { ...(filter.clientAccountId ? { clientAccountId: filter.clientAccountId } : {}), ...(filter.status ? { status: filter.status } : {}) },
    orderBy: { createdAt: "desc" },
    take: 300,
    select: {
      id: true,
      clientAccountId: true,
      title: true,
      topic: true,
      topicSource: true,
      keyword: true,
      imageSource: true,
      imageDriveFileId: true,
      status: true,
      warning: true,
      error: true,
      wpUrl: true,
      autoPublished: true,
      createdAt: true,
      publishedAt: true,
      clientAccount: { select: { businessName: true } },
      socialPosts: { select: { id: true, channel: true, status: true } },
    },
  });
}

export async function getBlogPost(id: string) {
  await requireAdminOrManager();
  return prisma.blogPost.findUnique({
    where: { id },
    include: { socialPosts: { orderBy: { channel: "asc" } }, clientAccount: { select: { businessName: true } } },
  });
}

export async function updateBlogDraft(
  id: string,
  patch: { title?: string; metaDescription?: string; social?: Partial<Record<SocialChannel, string>> }
): Promise<ActionResult> {
  await requireAdminOrManager();
  const post = await prisma.blogPost.findUnique({ where: { id }, include: { socialPosts: { select: { id: true, channel: true } } } });
  if (!post) return { ok: false, error: "Post not found" };
  if (post.status !== "PENDING_APPROVAL") return { ok: false, error: "Only posts awaiting approval can be edited" };

  const data: { title?: string; metaDescription?: string } = {};
  if (patch.title !== undefined) {
    const t = clean(patch.title);
    if (!t || t.length > BLOG_LIMITS.titleMax) return { ok: false, error: `Title must be 1-${BLOG_LIMITS.titleMax} characters` };
    data.title = t;
  }
  if (patch.metaDescription !== undefined) {
    const m = clean(patch.metaDescription);
    if (m.length < BLOG_LIMITS.metaMin || m.length > BLOG_LIMITS.metaMax)
      return { ok: false, error: `Meta description must be ${BLOG_LIMITS.metaMin}-${BLOG_LIMITS.metaMax} characters` };
    data.metaDescription = m;
  }
  const socialUpdates: { id: string; text: string }[] = [];
  for (const [ch, raw] of Object.entries(patch.social ?? {}) as [SocialChannel, string][]) {
    const row = post.socialPosts.find((s) => s.channel === ch);
    if (!row) continue;
    const text = clean(raw);
    if (!text) return { ok: false, error: `${ch} text can't be empty` };
    if (text.length > CHANNEL_LIMITS[ch]) return { ok: false, error: `${ch} text must be at most ${CHANNEL_LIMITS[ch]} characters` };
    socialUpdates.push({ id: row.id, text });
  }
  if (Object.keys(data).length) await prisma.blogPost.update({ where: { id }, data });
  for (const s of socialUpdates) await prisma.socialPost.update({ where: { id: s.id }, data: { text: s.text } });
  revalidatePath(CONTENT_PATH);
  return { ok: true };
}

export async function approveBlogPost(id: string) {
  const { userId } = await requireAdminOrManager();
  const r = await publishBlogPost(id, { userId });
  revalidatePath(CONTENT_PATH);
  return r;
}

export async function rejectBlogPost(id: string, note: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const post = await prisma.blogPost.findUnique({ where: { id }, select: { id: true, status: true, topicId: true } });
  if (!post) return { ok: false, error: "Post not found" };
  if (post.status !== "PENDING_APPROVAL" && post.status !== "FAILED")
    return { ok: false, error: "Only unpublished posts can be rejected" };
  await prisma.blogPost.update({ where: { id }, data: { status: "REJECTED", note: note.trim() || null, approvedById: userId } });
  if (post.topicId) await prisma.blogTopic.update({ where: { id: post.topicId }, data: { status: "QUEUED" } });
  revalidatePath(CONTENT_PATH);
  return { ok: true };
}

export async function retryBlogSocial(socialPostId: string) {
  await requireAdminOrManager();
  const r = await retrySocialPost(socialPostId);
  revalidatePath(CONTENT_PATH);
  return r;
}

export async function listBlogClients() {
  await requireAdminOrManager();
  const rows = await prisma.automationClient.findMany({
    where: { automation: { key: BLOG_AUTOMATION_KEY } },
    select: { clientAccount: { select: { id: true, businessName: true } } },
    orderBy: { clientAccount: { businessName: "asc" } },
  });
  return rows.map((r) => r.clientAccount);
}
```

**Note:** `requireAdminOrManager()` (`src/lib/agents/auth.ts`) returns `{ userId, role }` and admits ADMIN, MANAGER and MEMBER (same gate the Photos actions use).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest src/actions/__tests__/blog.test.ts`
Expected: PASS. (The reject test expects `rejectBlogPost` to accept `PENDING_APPROVAL`; the mock row matches.)

---

### Task 12: Seed script (skill + disabled automation)

**Files:**
- Create: `scripts/seed-blog-social-skill.ts`

**Interfaces:**
- Consumes: `BLOG_AUTOMATION_KEY`, `computeNextRun`.
- Produces: `Skill` `blog_syndication` (CLAUDE_CODE, `magnetos-runner`), `Automation` `blog-social` (weekly, disabled, `digestChannel: "blog-syndication"`).

- [ ] **Step 1: Write the script**

```ts
/**
 * Seed the "Blog & Social" skill (CLAUDE_CODE, generic magnetos-runner) + a
 * WEEKLY Automation (per-client cadence is enforced by blog_run_context's
 * NOT_DUE). Idempotent: upserts the skill; creates the automation only if
 * absent. Seeded DISABLED — enroll a pilot client, set Blog settings, click
 * "Make due now", Run now, review in Tools → Content, then enable.
 *
 * Usage: npx tsx scripts/seed-blog-social-skill.ts
 */
import 'dotenv/config'
import prisma from '@/lib/prisma'
import { computeNextRun } from '@/lib/agents/skills/scheduler'
import { BLOG_AUTOMATION_KEY } from '@/lib/blog/constants'

async function main() {
  const inputSchema = [
    { name: 'clientAccountId', type: 'string', required: true, description: 'ClientAccount id (injected by fan-out)' },
    { name: 'clientName', type: 'string', required: true, description: 'Client business name' },
  ]

  const promptTemplate = [
    'You are running "Blog & Social" for "{{clientName}}" (clientAccountId: {{clientAccountId}}).',
    'You are headless: nobody can answer questions. You WRITE. MagnetOS validates, stores and publishes.',
    'Tools: blog_run_context, blog_submit, photo_preview (MagnetOS MCP), plus web search for fact-checking. Never publish anything yourself.',
    '',
    'Steps:',
    '1. Call blog_run_context. If "blocked" is "NOT_DUE", return exactly: NOT_DUE. If "blocked" is anything else, return exactly: BLOCKED, <blocked text>.',
    '2. Topic: if topic.source is "QUEUED", write about that topic (use its keyword and notes; pass its id as topicId). Otherwise pick ONE suggestion, preferring source "GSC" with the most impressions, that fits the client\'s services and is not already covered by recentPosts.',
    '3. Write the blog post for local SEO, in the client\'s voice (use the client context you were given):',
    '   - title ≤ 60 characters, includes the keyword naturally; metaDescription 50-155 characters with a reason to click.',
    '   - html: 800-1500 words; an intro, at least 2 <h2> sections (use <h3> inside when helpful), a short FAQ as <h3> questions, and a closing call to action.',
    '   - Allowed tags only: h2, h3, p, ul, ol, li, strong, em, a, blockquote. No h1, no images, no inline styles.',
    '   - At least 2 links to pages on the client\'s own site (a service page from recentPosts or the website, and the contact page). Never link to other sites.',
    '   - Mention the service areas naturally. Never invent prices, guarantees, awards, reviews, years in business or licenses. No keyword stuffing. No em or en dashes.',
    '4. Image: if a photo name matches the topic\'s service, call photo_preview to check it and use { "driveFileId": "..." }. If none fits, use { "generate": "<photo-realistic prompt, no text, no logos>" }.',
    '5. Social: for EVERY channel in context.channels write one text within its maxChars:',
    '   - GBP: 2-4 sentences, local and helpful, no hashtags (MagnetOS adds the Learn more button).',
    '   - FACEBOOK: conversational, 1-3 short paragraphs, may end with the question to the reader.',
    '   - INSTAGRAM: hook first line, 3-6 relevant hashtags at the end, NO links.',
    '   - LINKEDIN: professional, 3-5 short lines.',
    '   - X: one punchy sentence under 280 characters.',
    '   - PINTEREST: one keyword-rich description sentence.',
    '6. Call blog_submit ONCE. If it returns an error, fix exactly what it lists and call it again (at most one retry). If it returns "NOT_DUE", stop and return NOT_DUE.',
    '7. Return ONLY the "headline" from blog_submit. No other prose.',
  ].join('\n')

  const skill = await prisma.skill.upsert({
    where: { name: 'blog_syndication' },
    update: { skillType: 'CLAUDE_CODE', claudeCodeSkillName: 'magnetos-runner', promptTemplate, inputSchema },
    create: {
      name: 'blog_syndication',
      displayName: 'Blog & Social',
      description:
        "Per-client cadence: writes an SEO blog post from a queued topic or the client's near-ranking search terms, plus a post for each social channel, and hands them to MagnetOS to publish (auto or after approval).",
      skillType: 'CLAUDE_CODE',
      claudeCodeSkillName: 'magnetos-runner',
      promptTemplate,
      inputSchema,
      enabled: true,
    },
  })

  const existing = await prisma.automation.findUnique({ where: { key: BLOG_AUTOMATION_KEY } })
  if (!existing) {
    const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } })
    if (!admin) throw new Error('No ADMIN user to own the automation')
    const cronExpr = '0 18 * * 1' // Mondays 18:00 UTC = Tue 2 AM PHT
    await prisma.automation.create({
      data: {
        key: BLOG_AUTOMATION_KEY,
        name: 'Blog & Social',
        description: 'Writes a blog post per client on their cadence, publishes it to WordPress and posts it to GBP (other channels as copy-ready drafts).',
        skillId: skill.id,
        cronExpr,
        enabled: false,
        digestChannel: 'blog-syndication',
        input: {},
        nextRunAt: computeNextRun(cronExpr),
        createdById: admin.id,
      },
    })
    console.log('Created blog-social automation (disabled).')
  } else {
    console.log('Automation already exists, left as-is.')
  }
  console.log('Seeded blog_syndication skill + automation')
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors. (Do **not** run the seed yet — it writes to the shared DB; run it in Task 15 after the user OKs.)

---

### Task 13: Blog settings sheet (Automations → Clients)

**Files:**
- Create: `src/components/automations/BlogSettingsSheet.tsx`
- Modify: `src/components/automations/AutomationClientsPanel.tsx`

**Interfaces:**
- Consumes: `getBlogSettings`, `updateBlogSettings`, `testBlogWordPress`, `addBlogTopic`, `moveBlogTopic`, `deleteBlogTopic` (Task 11); `ALL_CHANNELS`, `CHANNEL_LABELS`, `BLOG_AUTOMATION_KEY`; `getConnector` is server-only — show "Manual" labels from a client-safe constant instead: `CONNECTED_CHANNELS = ["GBP"]` exported from `src/lib/blog/constants.ts` (add it, and keep it in sync with `channels/index.ts`; add a comment in both files).
- Produces: `BlogSettingsSheet({ clientAccountId, clientName, open, onOpenChange })`.

- [ ] **Step 1: Add `CONNECTED_CHANNELS` to `src/lib/blog/constants.ts`**

```ts
/** Channels with a live connector (keep in sync with src/lib/blog/channels/index.ts). Others publish as Manual drafts. */
export const CONNECTED_CHANNELS: SocialChannel[] = ["GBP"];
```

- [ ] **Step 2: Build `src/components/automations/BlogSettingsSheet.tsx`**

Mirror `PhotoSettingsSheet.tsx` structure (Sheet + `useTransition` save/test, toast on result). Sections, top to bottom:

1. **Schedule** — `Select` for cadence (Monthly / Every 2 weeks / Weekly); line of muted text "Next post due: <date | now>"; outline button **Make due now** → `updateBlogSettings(id, { makeDueNow: true })` then reload.
2. **Publishing** — `Switch` "Auto-publish (skip approval)".
3. **Channels** — one checkbox row per `ALL_CHANNELS` with `CHANNEL_LABELS[ch]`; channels not in `CONNECTED_CHANNELS` show a `Manual` pill (`bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-1 ring-inset ring-amber-500/25`) and helper text "Written for you to copy and post until this channel is connected."
4. **WordPress** — inputs Site URL, Username, App password (placeholder "•••• saved" when `hasWpPassword`; empty keeps the saved one), **Test connection** button → `testBlogWordPress(id, draft)`; on success toast "Connected as <user>" and populate a **Category** `Select` from the returned categories (plus "Uncategorized / default" = null).
5. **Topic queue** — list of queued topics (topic in `font-medium`, keyword muted) with up/down `ChevronUp`/`ChevronDown` icon buttons and a `Trash2` button; an add row with Topic (required), Keyword, Notes inputs and **Add**. Empty state: "No queued topics. The agent will pick from the client's search data."
6. Footer: **Save** (sends cadence, autoPublish, channels, wp fields — `wpAppPassword` only when typed — and wpCategoryId).

Use semantic tokens only; headings `text-[13px] font-semibold`; section dividers `border-t border-border/60 pt-4`.

- [ ] **Step 3: Hook it into `AutomationClientsPanel.tsx`**

Next to the photo gear, add the same `Tooltip` + `Button` block gated on `automationKey === BLOG_AUTOMATION_KEY`, opening `BlogSettingsSheet` via a `blogFor` state (same shape as `photoFor`); tooltip "Blog settings: cadence, channels, WordPress, topics". Render `{blogFor && <BlogSettingsSheet key={blogFor.id} ... />}` next to the photo sheet.

- [ ] **Step 4: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

---

### Task 14: Tools → Content page (results table + side panel) + sidebar

**Files:**
- Create: `src/app/(dashboard)/tools/content/page.tsx`, `src/components/tools/content/BlogPostsView.tsx`, `src/components/tools/content/BlogPostPanel.tsx`
- Modify: `src/components/shared/sidebar.tsx`

**Interfaces:**
- Consumes: `listBlogPosts`, `listBlogClients`, `getBlogPost`, `updateBlogDraft`, `approveBlogPost`, `rejectBlogPost`, `retryBlogSocial` (Task 11); `CHANNEL_LABELS`, `CHANNEL_LIMITS`.

- [ ] **Step 1: Page** `src/app/(dashboard)/tools/content/page.tsx` — copy the Vault page header pattern: eyebrow `Tools · Content` with `Newspaper` icon (sky accent: `text-sky-600 dark:text-sky-400`, gradient `from-sky-500/40`), title "Content", subtitle "Blog posts written by the Blog & Social automation, and the social posts made from them. Approve, edit, retry or copy from here." Body: `<BlogPostsView initialPosts={await listBlogPosts()} clients={await listBlogClients()} />`. `export const dynamic = "force-dynamic"`, `await requireAdminOrManager()` first.

- [ ] **Step 2: `BlogPostsView.tsx`** (client component)
   - Toolbar: client `Select` (All clients + `clients`), status `Select` (All / Awaiting approval / Published / Partly published / Failed / Rejected); refetch via `listBlogPosts(filter)` in a transition.
   - Table in the scroll container pattern from `VaultView` (`overflow-auto rounded-2xl border border-border/60 max-h-[70vh]`, `thead` `sticky top-0 z-10 bg-card`), columns: Client · Title (+ keyword muted below) · Topic (pill `Queued` sky / `Agent` primary) · Image (`Photo` / `AI` / `—`, amber dot when `warning`) · Status pill · Channels (one small icon per social post: filled emerald = PUBLISHED, rose = FAILED, amber = MANUAL, muted = PENDING/SKIPPED; `title` attr = channel label + status) · Created (relative).
   - Status pill colors: PENDING_APPROVAL amber, PUBLISHING primary, PUBLISHED emerald, PARTIAL amber, FAILED rose, REJECTED muted.
   - Row click → opens `BlogPostPanel` with the id; after any panel action, refetch the list.
   - Empty state: icon chip + "No blog posts yet" + "Enroll a client in Automations → Blog & Social and run it."

- [ ] **Step 3: `BlogPostPanel.tsx`** (right `Sheet`, `sm:max-w-[760px]`)
   - Loads `getBlogPost(id)`.
   - Header: client name, status pill, `Open post` link (`wpUrl`, new tab) when set; error (rose box) and warning (amber box) when present.
   - **Editable while `PENDING_APPROVAL`:** Title `Input` (counter `n/60`), Meta description `Textarea` (counter `n/155`), and one `Textarea` per social post with a counter against `CHANNEL_LIMITS`; **Save changes** → `updateBlogDraft`.
   - **Preview:** featured image (`https://drive.google.com/thumbnail?id=<imageDriveFileId>&sz=w800` in an `<img>` with rounded corners) + the HTML rendered with `dangerouslySetInnerHTML` inside a `prose prose-sm dark:prose-invert max-w-none` box (HTML is sanitized server-side in `validateDraft`, so rendering it is safe; add a code comment saying so).
   - **Social list** (read mode, or after publish): channel label, status pill, text, and per status: MANUAL → **Copy** (`navigator.clipboard.writeText(text + "\n\n" + wpUrl)`, toast "Copied"); FAILED → error text + **Retry** → `retryBlogSocial`; PUBLISHED → "Posted" + link when `url`.
   - Footer (only `PENDING_APPROVAL` / `FAILED`): **Reject** (opens a small inline note `Textarea` + confirm → `rejectBlogPost`) and primary **Approve & publish** → `approveBlogPost`; show a spinner while publishing; toast the resulting status.

- [ ] **Step 4: Sidebar** — in `src/components/shared/sidebar.tsx`, inside the `isAdminOrManager` tools array, add after GBP Automation:
```ts
          { title: "Content", href: "/tools/content", icon: Newspaper },
```
and import `Newspaper` from `lucide-react`.

- [ ] **Step 5: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 6: Browser check** — ask the user to run `npm run dev` and sign in (do not start the server yourself). Then verify `/tools/content` (empty state, filters) and the Blog settings sheet in **light and dark** mode; fix any contrast/alignment issues per `docs/ui-patterns.md` §13.5.

---

### Task 15: Docs, full verification, seed (with approval)

**Files:**
- Modify: `CLAUDE.md` (new "Blog & Social Automation" section after "Photo Optimization Automation"; add `DISCORD_WEBHOOK_BLOG_SYNDICATION` to the env block; bump the MCP tool list/count to 44 with `blog_run_context`, `blog_submit`)
- Modify: `docs/superpowers/goals/2026-09-27-bryce-roadmap.md` (goal 5: tick build items, add pilot + Meta connector follow-ups)

- [ ] **Step 1: CLAUDE.md section** (concise, mirrors the Photo section):

```markdown
### Blog & Social Automation
Per-client cadence (weekly / biweekly / monthly) automation (Bryce roadmap #5, in-house replacement for Fooch/SoMePoster): writes an SEO blog post, publishes it to the client's WordPress, and posts it to GBP; other channels (Facebook, Instagram, LinkedIn, X, Pinterest) are stored as copy-ready **Manual** drafts until their connector ships. Spec: `docs/superpowers/specs/2026-09-30-blog-social-automation-design.md`.

- **Runs through Automations** (`/automations/blog-social`, key `blog-social`, seeded disabled by `scripts/seed-blog-social-skill.ts`, cron weekly): the shared fan-out runs every enrolled client; `blog_run_context` returns `blocked: "NOT_DUE"` for clients whose `BlogAutomationConfig.nextDueAt` is in the future. `blog_submit` claims the period atomically (`updateMany` on `nextDueAt`), so one post per client per period. The agent (`blog_syndication` skill, `magnetos-runner`) only writes; MCP tools in `src/lib/blog/mcp-tools.ts`.
- **Topics:** team queue (`BlogTopic`, Blog settings sheet) first; otherwise GSC striking-distance queries (positions 4–20, 90 days, via `magnetQuery`) minus already-covered posts; fallback service × city (`src/lib/blog/topics.ts`).
- **MagnetOS does validation + publishing** (`src/lib/blog/`): `validate.ts` (sanitize-html allowlist, 800–1500 words, ≥ 2 H2, ≥ 2 internal links on the client domain, channel limits), `publish.ts` (WordPress first via `wpCreatePost` — `wpPostId` saved immediately so retries never duplicate; meta description as excerpt + Yoast/RankMath meta when REST-writable; then each connector), `channels/` (one `ChannelConnector` per network; only `gbp.ts` today, via `createLocalPost` + LEARN_MORE, recorded only in `SocialPost`). Status PUBLISHED / PARTIAL / FAILED (WordPress failure = no social attempts).
- **Images:** a photo from the client's Photo Optimization "Optimized Photos" folder (read-only), or an AI image via the image-gen defaults; image failures never block a post (warning on the row).
- **Models:** `BlogAutomationConfig`, `BlogTopic`, `BlogPost`, `SocialPost`. Migration `20260930000000_blog_social`.
- **UI:** Blog settings sheet (gear) on Automations → Blog & Social → Clients (cadence, auto-publish, channels, own WordPress creds pre-filled from Photo settings, category, **Make due now**, topic queue); **Tools → Content** (`/tools/content`) results table + side panel (edit title/meta/social texts before approval, Approve & publish, Reject → re-queues a queued topic, per-channel Retry, Copy for Manual).
- **Independent** of GBP Posts and Photo Optimization (no shared state; the shared automation scheduler is untouched).
```

- [ ] **Step 2: Full verification**

Run:
```bash
npx tsc --noEmit
npm run lint
npx jest
```
Expected: all pass. Report the exact counts. If any unrelated pre-existing test fails, report it rather than fixing it.

- [ ] **Step 3: Ask the user before seeding** — "Ready to seed the disabled `blog-social` automation + `blog_syndication` skill into the shared DB (`npx tsx scripts/seed-blog-social-skill.ts`)?" Run only after a yes, then confirm the Automation row exists and `enabled = false`.

- [ ] **Step 4: Update the roadmap** goal 5 checklist (build done; pending: pilot on one client — enroll, Blog settings, Make due now, Run now, approve, check WordPress + GBP; set `DISCORD_WEBHOOK_BLOG_SYNDICATION` on Railway; Facebook + Instagram connector spec after Meta Business Verification).

- [ ] **Step 5: Report** — summarize what was built, test counts, and that nothing is committed; wait for the user to ask before committing.
