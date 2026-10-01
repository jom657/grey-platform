# Blog Pipeline Stage 0: Keyword Research Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement `kw-weakness-finder` inside MagnetOS. The agent proposes 10–15 long-tail keywords. MagnetOS scores them against the live SERP, the team approves the list in Tools → Content, and approved keywords land on the client's SEO sheet "Blogs" tab and in the writing queue. A Done MagnetOS task records the work. The writer then only writes from approved keywords.

**Architecture:** The Blog & Social run gets two modes (`RESEARCH` / `WRITE`) decided by `blog_run_context`. Research scoring is deterministic MagnetOS code (DataForSEO organic top 10 + mcpscraper PAA / AI Overview) behind a new `blog_research_submit` MCP tool. Approval is a server action. It writes `BlogTopic` rows, appends to the Google Sheet through the Sheets API (MagnetOS's existing Google OAuth client), and creates a task on the client's SEO board. Social writing is switched off.

**Tech Stack:** Next.js 16 server actions, Prisma 7 (additive migration), googleapis (Drive + Sheets v4), DataForSEO REST (`dfsPost`), mcpscraper, MCP SDK, Jest, shadcn/ui.

**Spec:** `docs/superpowers/specs/2026-10-01-blog-pipeline-alignment-design.md` (§4, §5, §8, §9). Parts 1 and 2 (Drive Doc, client approval, publish & index) are separate plans written after this one ships.

## Global Constraints

- Migrations are **additive only**; the DB is shared with production. Generate with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script -o <dir>/migration.sql`, apply with `npx prisma migrate deploy`, then `npx prisma generate`, and ask the user to restart `npm run dev`.
- **Never commit** unless the user asks. Commit steps below are written as "stage for commit"; run `git add` only, and `git commit` only after the user says so (trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`).
- Never modify `runClientOnce` in `src/lib/automations/scheduler.ts`.
- Don't start the dev server; the user runs `npm run dev`. Verify UI in light **and** dark mode when the user has it running.
- Published copy: no em/en dashes. Sheet strings copied verbatim from the skill keep their em dashes (`Idea — Tier 1`, the tab title row).
- Rubric, tiers, columns, colors and widths come verbatim from `kw-weakness-finder` (spec §4).
- Active clients only (existing `listBlogClients` rule).
- Every Google call that touches the client's files passes `supportsAllDrives: true` (client folders live on shared drive `0ADBm_VMQM46-Uk9PVA`).
- Checks to run after each task: `npx jest src/lib/blog` (and any new test path), `npx tsc --noEmit`, `npx eslint <touched paths>`.

---

### Task 1: Google OAuth helper + scope check

**Files:**
- Modify: `src/lib/google-drive.ts:1-33`
- Create: `scripts/check-google-scopes.ts`

**Interfaces:**
- Produces: `getGoogleOAuthClient(): InstanceType<typeof google.auth.OAuth2> | null` (exported from `src/lib/google-drive.ts`), used by Task 8.

- [ ] **Step 1: Extract the OAuth client**

In `src/lib/google-drive.ts`, replace the body of `getDriveClient` so both Drive and Sheets share one builder:

```ts
/** OAuth2 client for Google APIs (reuses the Gmail OAuth credentials). null = not configured. */
export function getGoogleOAuthClient() {
  if (!process.env.GMAIL_CLIENT_ID || !process.env.GMAIL_CLIENT_SECRET || !process.env.GMAIL_REFRESH_TOKEN) return null;
  const oauth2Client = new google.auth.OAuth2(process.env.GMAIL_CLIENT_ID, process.env.GMAIL_CLIENT_SECRET);
  oauth2Client.setCredentials({ refresh_token: process.env.GMAIL_REFRESH_TOKEN });
  return oauth2Client;
}

// Initialize OAuth2 client for Google Drive (reuses Gmail OAuth credentials)
export function getDriveClient(): drive_v3.Drive | null {
  const auth = getGoogleOAuthClient();
  return auth ? google.drive({ version: "v3", auth }) : null;
}
```

- [ ] **Step 2: Write the scope check script**

```ts
/**
 * Verifies MagnetOS's Google OAuth token can do what the blog pipeline needs:
 * search Drive across shared drives (find the client's SEO sheet) and read/write
 * Google Sheets (the "Blogs" tab).
 *
 * Usage: npx tsx scripts/check-google-scopes.ts [spreadsheetId]
 */
import 'dotenv/config'
import { google } from 'googleapis'
import { getGoogleOAuthClient } from '@/lib/google-drive'

async function main() {
  const auth = getGoogleOAuthClient()
  if (!auth) throw new Error('GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET / GMAIL_REFRESH_TOKEN not set')
  const { token } = await auth.getAccessToken()
  const info = await auth.getTokenInfo(token!)
  console.log('Scopes:', info.scopes.join(' '))

  const drive = google.drive({ version: 'v3', auth })
  const r = await drive.files.list({
    q: "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
    pageSize: 3,
    fields: 'files(id,name)',
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
    corpora: 'allDrives',
  })
  console.log('Drive search (all drives) OK:', (r.data.files ?? []).map((f) => f.name))

  const id = process.argv[2]
  if (id) {
    const s = await google.sheets({ version: 'v4', auth }).spreadsheets.get({
      spreadsheetId: id,
      fields: 'properties.title,sheets.properties.title',
    })
    console.log('Sheets read OK:', s.data.properties?.title, (s.data.sheets ?? []).map((x) => x.properties?.title))
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error('FAILED:', e instanceof Error ? e.message : e)
    process.exit(1)
  })
```

- [ ] **Step 3: Run it**

Run: `npx tsx scripts/check-google-scopes.ts <a client's SEO sheet id>` (ask the user for one known sheet id, e.g. Believe Plumbing's).
Expected: the scopes include `https://www.googleapis.com/auth/drive` (or `.../spreadsheets`). The Drive search lists 3 sheets, and the Sheets read prints the tab names.
**If it fails with `insufficient scopes` / `403`: STOP.** Report to the user that the Google refresh token must be re-minted with `drive` + `spreadsheets`. That's an admin step; don't work around it.

- [ ] **Step 4: Typecheck + stage**

Run: `npx tsc --noEmit` → no errors.
`git add src/lib/google-drive.ts scripts/check-google-scopes.ts`

---

### Task 2: Schema + migration

**Files:**
- Modify: `prisma/schema.prisma` (enums near line 2406, `BlogAutomationConfig`, `BlogTopic`, `ClientAccount` relations)
- Create: `prisma/migrations/20261001010000_blog_keyword_research/migration.sql` (generated)

**Interfaces:**
- Produces: `BlogTopicSource.RESEARCH`, `BlogResearchStatus`, model `BlogKeywordResearch`, the new `BlogTopic` / `BlogAutomationConfig` fields listed below (used by Tasks 6, 9, 10, 11).

- [ ] **Step 1: Edit the schema**

```prisma
enum BlogTopicSource {
  QUEUED
  AGENT
  RESEARCH
}

enum BlogResearchStatus {
  PENDING_APPROVAL
  APPROVED
  REJECTED
}
```

In `model BlogAutomationConfig`, after `wpCategoryId`:

```prisma
  seoSheetId         String? // client's main SEO sheet (kw-weakness-finder Step 8 / blog-pipeline)
  location           String? // DataForSEO location_name override, e.g. "Tampa,Florida,United States"
  manualMode         String? // "RESEARCH" | "WRITE" for the pending manual run
  manualSeedTopic    String?
  researchRemindedAt DateTime?
```

In `model BlogTopic`, after `notes`:

```prisma
  source          BlogTopicSource @default(QUEUED)
  angle           String?
  serpScore       Int?
  currentRank     Float?
  paa             Json?
  aiOverview      Json?
  researchId      String?
  sheetRow        Int?
```

New model (after `BlogTopic`):

```prisma
// kw-weakness-finder run: scored keyword table awaiting the team's APPROVE.
model BlogKeywordResearch {
  id              String             @id @default(cuid())
  clientAccountId String
  clientAccount   ClientAccount      @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  status          BlogResearchStatus @default(PENDING_APPROVAL)
  seedTopic       String?
  location        String
  rows            Json // ResearchRow[]
  summary         Json // ResearchSummary
  notes           String?            @db.Text
  rejectNote      String?
  decidedById     String?
  decidedAt       DateTime?
  steps           Json? // { sheet, task } results after approval
  createdAt       DateTime           @default(now())

  @@index([clientAccountId, createdAt])
  @@index([status])
}
```

In `model ClientAccount` next to `blogPosts BlogPost[]`:

```prisma
  blogKeywordResearch BlogKeywordResearch[]
```

- [ ] **Step 2: Generate the migration**

Run (PowerShell):
```
New-Item -ItemType Directory -Force prisma/migrations/20261001010000_blog_keyword_research | Out-Null
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script -o prisma/migrations/20261001010000_blog_keyword_research/migration.sql
```
Expected SQL contains only `ALTER TYPE "BlogTopicSource" ADD VALUE 'RESEARCH'`, `CREATE TYPE "BlogResearchStatus"`, `ALTER TABLE ... ADD COLUMN` lines, `CREATE TABLE "BlogKeywordResearch"`, indexes and the FK. **If it contains any `DROP` or `ALTER COLUMN ... TYPE`, STOP and report.**

- [ ] **Step 3: Apply + generate**

Run: `npx prisma migrate deploy; if ($?) { npx prisma generate }`
Expected: `20261001010000_blog_keyword_research` applied; client generated. Tell the user to restart `npm run dev`.

- [ ] **Step 4: Stage**

`git add prisma/schema.prisma prisma/migrations/20261001010000_blog_keyword_research`

---

### Task 3: Weakness scoring (pure)

**Files:**
- Create: `src/lib/blog/research/score.ts`
- Test: `src/lib/blog/research/__tests__/score.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type SerpRow = { position: number; title: string; url: string; domain: string };
  export type Signals = { forum: number; social: number; directory: number; weakTitle: number; nonAuth: number };
  export type Tier = "TIER_1" | "TIER_2" | "SKIP";
  export type Angle = "cost guide" | "how-to" | "comparison" | "local service" | "problem-solution";
  export type ResearchRow = {
    keyword: string; workingTitle: string; score: number; signals: Signals; tier: Tier; angle: Angle | null;
    currentRank: number | null; paa: string[]; aiOverview: { detected: boolean; citations: string[] } | null;
    serpTop: { domain: string; title: string }[]; skipped?: string;
  };
  export type ResearchSummary = { tier1: number; tier2: number; skip: number; top3: string[]; patterns: string[] };
  export function scoreSerp(keyword: string, serp: SerpRow[]): { score: number; signals: Signals };
  export function tierOf(score: number): Tier;
  export function angleOf(keyword: string): Angle;
  export function signalsLabel(s: Signals): string;   // "forum:2 social:1 dir:1 title:3 small:2" | "none"
  export function summarizeResearch(rows: ResearchRow[]): ResearchSummary;
  export function formatResearchTable(rows: ResearchRow[]): string; // the skill's fixed-width table
  ```

- [ ] **Step 1: Write the failing tests**

```ts
import { scoreSerp, tierOf, angleOf, signalsLabel, summarizeResearch, formatResearchTable, type ResearchRow } from "@/lib/blog/research/score";

const r = (domain: string, title: string, i = 1) => ({ position: i, domain, title, url: `https://${domain}/x` });

it("scores forum/social/directory once per result, weak titles and small sites (kw-weakness-finder rubric)", () => {
  const out = scoreSerp("tankless water heater repair sandpoint", [
    r("reddit.com", "Tankless water heater repair in Sandpoint?"), // forum 20, title ok
    r("diy.stackexchange.com", "Water heater not heating"), // forum 20 + weak title 10
    r("yelp.com", "Top 10 Tankless Water Heater Repair near Sandpoint"), // social 15 (yelp counted once)
    r("angi.com", "Water heater pros"), // directory 10 + weak 10
    r("smallplumber.com", "Tankless Water Heater Repair Sandpoint ID"), // small site 5
    r("homedepot.com", "Tankless water heaters"), // authority: weak 10 only
  ]);
  expect(out.signals).toEqual({ forum: 2, social: 1, directory: 1, weakTitle: 3, nonAuth: 1 });
  expect(out.score).toBe(20 + 20 + 10 + 15 + 10 + 10 + 5 + 10);
});

it("caps the composite at 100", () => {
  const serp = Array.from({ length: 10 }, (_, i) => r("reddit.com", "unrelated", i + 1));
  expect(scoreSerp("roof leak mesa", serp).score).toBe(100);
});

it("treats plurals as the same word for the title check", () => {
  expect(scoreSerp("roof leaks mesa", [r("x.org", "Roof Leak Repair in Mesa")]).signals.weakTitle).toBe(0);
});

it("assigns tiers", () => {
  expect(tierOf(60)).toBe("TIER_1");
  expect(tierOf(59)).toBe("TIER_2");
  expect(tierOf(30)).toBe("TIER_2");
  expect(tierOf(29)).toBe("SKIP");
});

it("assigns angles", () => {
  expect(angleOf("how much does a panel upgrade cost in phoenix")).toBe("cost guide");
  expect(angleOf("tankless vs tank water heater sandpoint")).toBe("comparison");
  expect(angleOf("best roofer in mesa")).toBe("comparison");
  expect(angleOf("how to fix a running toilet")).toBe("how-to");
  expect(angleOf("ac breaker keeps tripping")).toBe("problem-solution");
  expect(angleOf("garage door repair gilbert")).toBe("local service");
});

const row = (keyword: string, score: number, extra: Partial<ResearchRow> = {}): ResearchRow => ({
  keyword,
  workingTitle: keyword,
  score,
  signals: { forum: 0, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 },
  tier: tierOf(score),
  angle: tierOf(score) === "SKIP" ? null : angleOf(keyword),
  currentRank: null,
  paa: [],
  aiOverview: null,
  serpTop: [],
  ...extra,
});

it("summarizes: tier counts, top 3 Tier 1 by score, patterns", () => {
  const rows = [
    row("a cost mesa", 90, { signals: { forum: 2, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 }, aiOverview: { detected: true, citations: [] } }),
    row("b mesa", 70),
    row("c mesa", 65),
    row("d mesa", 61),
    row("e mesa", 40),
    row("f mesa", 10),
  ];
  const s = summarizeResearch(rows);
  expect(s).toMatchObject({ tier1: 4, tier2: 1, skip: 1, top3: ["a cost mesa", "b mesa", "c mesa"] });
  expect(s.patterns).toContain("Forums in the top 10 for 1 of 6 keywords");
  expect(s.patterns).toContain("AI Overview on 1 of 6 keywords");
});

it("labels signals and formats the table like the skill", () => {
  expect(signalsLabel({ forum: 2, social: 1, directory: 1, weakTitle: 0, nonAuth: 0 })).toBe("forum:2 social:1 dir:1");
  expect(signalsLabel({ forum: 0, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 })).toBe("none");
  const t = formatResearchTable([row("roof leak mesa", 72)]);
  expect(t.split("\n")[0]).toMatch(/^KEYWORD\s+SCORE\s+SIGNALS\s+ANGLE\s+TIER$/);
  expect(t).toMatch(/roof leak mesa\s+72\s+none\s+problem-solution\s+Tier 1/);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/lib/blog/research/__tests__/score.test.ts`
Expected: FAIL, `Cannot find module '@/lib/blog/research/score'`.

- [ ] **Step 3: Implement**

```ts
// kw-weakness-finder Steps 4-6, deterministic so every run scores the same way.

export type SerpRow = { position: number; title: string; url: string; domain: string };
export type Signals = { forum: number; social: number; directory: number; weakTitle: number; nonAuth: number };
export type Tier = "TIER_1" | "TIER_2" | "SKIP";
export type Angle = "cost guide" | "how-to" | "comparison" | "local service" | "problem-solution";
export type ResearchRow = {
  keyword: string;
  workingTitle: string;
  score: number;
  signals: Signals;
  tier: Tier;
  angle: Angle | null;
  currentRank: number | null;
  paa: string[];
  aiOverview: { detected: boolean; citations: string[] } | null;
  serpTop: { domain: string; title: string }[];
  skipped?: string;
};
export type ResearchSummary = { tier1: number; tier2: number; skip: number; top3: string[]; patterns: string[] };

export const FORUM_DOMAINS = ["reddit.com", "quora.com", "stackexchange.com", "answers.yahoo.com"];
// yelp is listed under both social and directory in the skill; counted once, as social.
export const SOCIAL_DOMAINS = ["facebook.com", "twitter.com", "x.com", "instagram.com", "pinterest.com", "linkedin.com", "yelp.com"];
export const DIRECTORY_DOMAINS = ["yellowpages.com", "angi.com", "thumbtack.com", "homeadvisor.com", "bbb.org"];
/** National brands / major publications: NOT "non-authoritative". */
export const AUTHORITY_DOMAINS = [
  "wikipedia.org", "youtube.com", "google.com", "amazon.com", "homedepot.com", "lowes.com", "forbes.com",
  "nerdwallet.com", "thisoldhouse.com", "bobvila.com", "cnet.com", "consumerreports.org", "bankrate.com",
  "nytimes.com", "familyhandyman.com", "hgtv.com", "realtor.com", "zillow.com", "investopedia.com",
  "energy.gov", "epa.gov", "webmd.com", "mayoclinic.org", "apple.com", "microsoft.com",
];

const POINTS = { forum: 20, social: 15, directory: 10, weakTitle: 10, nonAuth: 5 } as const;
const STOP = new Set(["a", "an", "the", "and", "or", "for", "in", "on", "of", "to", "my", "your", "is", "do", "does", "near", "me", "with", "at"]);

const onList = (domain: string, list: string[]) => {
  const d = domain.toLowerCase().replace(/^www\./, "");
  return list.some((x) => d === x || d.endsWith(`.${x}`));
};
const isAuthority = (domain: string) => onList(domain, AUTHORITY_DOMAINS) || /\.(gov|edu)$/i.test(domain);

const norm = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !STOP.has(w))
    .map(norm);

/** Weak = the title doesn't contain every significant word of the keyword (plural-insensitive). */
function isWeakTitle(keyword: string, title: string): boolean {
  const have = new Set(words(title));
  return !words(keyword).every((w) => have.has(w));
}

export function scoreSerp(keyword: string, serp: SerpRow[]): { score: number; signals: Signals } {
  const signals: Signals = { forum: 0, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 };
  for (const r of serp.slice(0, 10)) {
    if (onList(r.domain, FORUM_DOMAINS)) signals.forum += 1;
    else if (onList(r.domain, SOCIAL_DOMAINS)) signals.social += 1;
    else if (onList(r.domain, DIRECTORY_DOMAINS)) signals.directory += 1;
    else if (!isAuthority(r.domain)) signals.nonAuth += 1;
    if (isWeakTitle(keyword, r.title)) signals.weakTitle += 1;
  }
  const raw =
    signals.forum * POINTS.forum +
    signals.social * POINTS.social +
    signals.directory * POINTS.directory +
    signals.weakTitle * POINTS.weakTitle +
    signals.nonAuth * POINTS.nonAuth;
  return { score: Math.min(100, raw), signals };
}

export function tierOf(score: number): Tier {
  return score >= 60 ? "TIER_1" : score >= 30 ? "TIER_2" : "SKIP";
}

export function angleOf(keyword: string): Angle {
  const k = keyword.toLowerCase();
  if (/\b(cost|costs|price|prices|pricing|how much|cheap|estimate)\b/.test(k)) return "cost guide";
  if (/\b(best|vs|versus|compare|comparison|or)\b/.test(k)) return "comparison";
  if (/\b(how to|how do|diy|fix|guide|steps)\b/.test(k)) return "how-to";
  if (/\b(not working|broken|leak|leaking|won'?t|keeps|signs|why|noise|smell|problem|tripping)\b/.test(k)) return "problem-solution";
  return "local service";
}

export function signalsLabel(s: Signals): string {
  const parts = [
    s.forum && `forum:${s.forum}`,
    s.social && `social:${s.social}`,
    s.directory && `dir:${s.directory}`,
    s.weakTitle && `title:${s.weakTitle}`,
    s.nonAuth && `small:${s.nonAuth}`,
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : "none";
}

const TIER_LABEL: Record<Tier, string> = { TIER_1: "Tier 1", TIER_2: "Tier 2", SKIP: "Skip" };

export function summarizeResearch(rows: ResearchRow[]): ResearchSummary {
  const n = rows.length;
  const count = (t: Tier) => rows.filter((r) => r.tier === t).length;
  const top3 = rows
    .filter((r) => r.tier === "TIER_1")
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((r) => r.keyword);
  const patterns: string[] = [];
  const forums = rows.filter((r) => r.signals.forum > 0).length;
  if (forums) patterns.push(`Forums in the top 10 for ${forums} of ${n} keywords`);
  const dirs = rows.filter((r) => r.signals.directory + r.signals.social >= 3).length;
  if (dirs) patterns.push(`Directories/social pages crowd the top 10 for ${dirs} of ${n} keywords`);
  const aio = rows.filter((r) => r.aiOverview?.detected).length;
  if (aio) patterns.push(`AI Overview on ${aio} of ${n} keywords`);
  const ranked = rows.filter((r) => r.currentRank !== null).length;
  if (ranked) patterns.push(`The site already gets impressions for ${ranked} of ${n} keywords`);
  const skipped = rows.filter((r) => r.skipped).length;
  if (skipped) patterns.push(`${skipped} keyword(s) returned no SERP results and were skipped`);
  return { tier1: count("TIER_1"), tier2: count("TIER_2"), skip: count("SKIP"), top3, patterns };
}

export function formatResearchTable(rows: ResearchRow[]): string {
  const kw = Math.max(36, ...rows.map((r) => r.keyword.length + 2));
  const line = (a: string, b: string, c: string, d: string, e: string) =>
    `${a.padEnd(kw)}${b.padEnd(7)}${c.padEnd(27)}${d.padEnd(18)}${e}`.trimEnd();
  return [
    line("KEYWORD", "SCORE", "SIGNALS", "ANGLE", "TIER"),
    ...rows.map((r) => line(r.keyword, String(r.score), signalsLabel(r.signals), r.angle ?? "—", TIER_LABEL[r.tier])),
  ].join("\n");
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx jest src/lib/blog/research/__tests__/score.test.ts`
Expected: PASS (7 tests). If the first test's arithmetic differs, recheck that the authority domain (homedepot) adds only the weak-title 10.

- [ ] **Step 5: Stage**

`git add src/lib/blog/research`

---

### Task 4: SERP fetchers (DataForSEO organic + mcpscraper extras)

**Files:**
- Create: `src/lib/blog/research/serp.ts`
- Modify: `src/lib/serp/providers/mcp-scraper.ts` (add extras parser + fetcher)
- Test: `src/lib/blog/research/__tests__/serp.test.ts`, `src/lib/serp/__tests__/mcp-scraper.test.ts` (append)

**Interfaces:**
- Consumes: `dfsPost` (`src/lib/dataforseo/client.ts`), `SerpRow` (Task 3).
- Produces:
  ```ts
  export function locationNameFor(area: string | null | undefined): string | null; // "Tampa, FL" → "Tampa,Florida,United States"
  export async function fetchOrganicTop10(keyword: string, location: string | null): Promise<{ rows: SerpRow[]; location: string }>;
  export function parseOrganicItems(items: unknown[]): SerpRow[];
  // mcp-scraper.ts
  export type SerpExtras = { paa: string[]; aiOverview: { detected: boolean; citations: string[] } | null };
  export function parseMcpScraperExtras(json: unknown): SerpExtras;
  export async function mcpScraperExtras(query: string, gl?: string): Promise<SerpExtras | null>; // null = no key / failed
  ```

- [ ] **Step 1: Write the failing tests**

`src/lib/blog/research/__tests__/serp.test.ts`:

```ts
jest.mock("@/lib/dataforseo/client", () => ({ dfsPost: jest.fn() }));
import { dfsPost } from "@/lib/dataforseo/client";
import { locationNameFor, parseOrganicItems, fetchOrganicTop10 } from "@/lib/blog/research/serp";

it("builds a DataForSEO location_name from a service area", () => {
  expect(locationNameFor("Tampa, FL")).toBe("Tampa,Florida,United States");
  expect(locationNameFor("Coeur d'Alene, Idaho")).toBe("Coeur d'Alene,Idaho,United States");
  expect(locationNameFor("North Idaho")).toBeNull();
  expect(locationNameFor(null)).toBeNull();
});

it("keeps organic items only, in rank order, top 10", () => {
  const items = [
    { type: "local_pack", rank_group: 1, domain: "x.com" },
    ...Array.from({ length: 12 }, (_, i) => ({ type: "organic", rank_group: 12 - i, domain: `d${12 - i}.com`, title: "t", url: `https://d${12 - i}.com/` })),
  ];
  const rows = parseOrganicItems(items);
  expect(rows).toHaveLength(10);
  expect(rows[0]).toEqual({ position: 1, domain: "d1.com", title: "t", url: "https://d1.com/" });
});

it("falls back to the US when the city location is rejected", async () => {
  (dfsPost as jest.Mock)
    .mockResolvedValueOnce({ tasks: [{ status_code: 40501, status_message: "Invalid Field: 'location_name'." }] })
    .mockResolvedValueOnce({ tasks: [{ status_code: 20000, result: [{ items: [{ type: "organic", rank_group: 1, domain: "a.com", title: "A", url: "https://a.com/" }] }] }] });
  const out = await fetchOrganicTop10("roof leak", "Nowhere,Florida,United States");
  expect(out.location).toBe("United States");
  expect(out.rows).toHaveLength(1);
  expect((dfsPost as jest.Mock).mock.calls[1][1][0]).toMatchObject({ keyword: "roof leak", location_code: 2840, depth: 10 });
});
```

Append to `src/lib/serp/__tests__/mcp-scraper.test.ts`:

```ts
import { parseMcpScraperExtras } from "../providers/mcp-scraper";

describe("parseMcpScraperExtras", () => {
  it("reads PAA questions and the AI Overview citations", () => {
    const out = parseMcpScraperExtras({
      result: {
        flat: [{ question: "How long does a tankless heater last?" }, "Why is my tankless heater cold?", { question: "How long does a tankless heater last?" }],
        aiOverview: { detected: true, citations: [{ url: "https://reddit.com/r/x" }, "https://a.com/"] },
      },
    });
    expect(out.paa).toEqual(["How long does a tankless heater last?", "Why is my tankless heater cold?"]);
    expect(out.aiOverview).toEqual({ detected: true, citations: ["https://reddit.com/r/x", "https://a.com/"] });
  });
  it("is empty when fields are missing", () => {
    expect(parseMcpScraperExtras({})).toEqual({ paa: [], aiOverview: null });
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx jest src/lib/blog/research/__tests__/serp.test.ts src/lib/serp/__tests__/mcp-scraper.test.ts`
Expected: FAIL (modules / exports missing).

- [ ] **Step 3: Implement `serp.ts`**

```ts
import { dfsPost } from "@/lib/dataforseo/client";
import type { SerpRow } from "@/lib/blog/research/score";

const US = 2840;
const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
const FULL = new Set(Object.values(STATES).map((s) => s.toLowerCase()));

/** "Tampa, FL" / "Tampa, Florida" → "Tampa,Florida,United States" (DataForSEO location_name). */
export function locationNameFor(area: string | null | undefined): string | null {
  const parts = (area ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const [city, st] = parts;
  const state = STATES[st.toUpperCase()] ?? (FULL.has(st.toLowerCase()) ? Object.values(STATES).find((s) => s.toLowerCase() === st.toLowerCase())! : null);
  return state ? `${city},${state},United States` : null;
}

type Item = { type?: string; rank_group?: number; domain?: string; title?: string; url?: string };

export function parseOrganicItems(items: unknown[]): SerpRow[] {
  return (items as Item[])
    .filter((i) => i?.type === "organic" && i.url)
    .sort((a, b) => (a.rank_group ?? 99) - (b.rank_group ?? 99))
    .slice(0, 10)
    .map((i) => ({
      position: i.rank_group ?? 0,
      domain: (i.domain ?? "").replace(/^www\./, "").toLowerCase(),
      title: i.title ?? "",
      url: i.url!,
    }));
}

type SerpResponse = { tasks?: { status_code?: number; status_message?: string; result?: { items?: unknown[] }[] }[] };

async function call(keyword: string, loc: { location_name: string } | { location_code: number }) {
  const json = await dfsPost<SerpResponse>("/v3/serp/google/organic/live/advanced", [
    { keyword, ...loc, language_code: "en", device: "desktop", depth: 10 },
  ]);
  const task = json.tasks?.[0];
  if (task?.status_code && task.status_code >= 40000) throw new Error(task.status_message ?? `DataForSEO ${task.status_code}`);
  return parseOrganicItems(task?.result?.[0]?.items ?? []);
}

/** kw-weakness-finder Step 3: top-10 organic results at the client's location (US fallback). */
export async function fetchOrganicTop10(keyword: string, location: string | null): Promise<{ rows: SerpRow[]; location: string }> {
  if (location) {
    try {
      return { rows: await call(keyword, { location_name: location }), location };
    } catch (e) {
      if (!/location/i.test(e instanceof Error ? e.message : String(e))) throw e;
    }
  }
  return { rows: await call(keyword, { location_code: US }), location: "United States" };
}
```

- [ ] **Step 4: Add the extras to `mcp-scraper.ts`** (append at the end of the file)

```ts
export type SerpExtras = { paa: string[]; aiOverview: { detected: boolean; citations: string[] } | null }

// kw-weakness-finder "Live data via MCP Scraper": result.flat[] = People Also Ask,
// result.aiOverview = { detected, citations[] }. Shapes vary, so read defensively.
export function parseMcpScraperExtras(json: unknown): SerpExtras {
  const res = (json as { result?: { flat?: unknown; aiOverview?: unknown } })?.result ?? {}
  const flat = Array.isArray(res.flat) ? res.flat : []
  const paa = [
    ...new Set(
      flat
        .map((f) => (typeof f === 'string' ? f : (f as { question?: unknown; title?: unknown })?.question ?? (f as { title?: unknown })?.title))
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .map((q) => q.trim()),
    ),
  ].slice(0, 10)
  const ai = res.aiOverview as { detected?: unknown; citations?: unknown } | undefined
  const aiOverview = ai
    ? {
        detected: ai.detected === true,
        citations: (Array.isArray(ai.citations) ? ai.citations : [])
          .map((c) => (typeof c === 'string' ? c : (c as { url?: unknown; domain?: unknown })?.url ?? (c as { domain?: unknown })?.domain))
          .filter((c): c is string => typeof c === 'string')
          .slice(0, 10),
      }
    : null
  return { paa, aiOverview }
}

/** People Also Ask + AI Overview for one query. null when MCP_SCRAPER_KEY is unset or the call fails (optional data). */
export async function mcpScraperExtras(query: string, gl = 'us'): Promise<SerpExtras | null> {
  const key = process.env.MCP_SCRAPER_KEY
  if (!key) return null
  try {
    const res = await fetch('https://mcpscraper.dev/harvest/sync', {
      method: 'POST',
      headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, gl, maxQuestions: 30 }),
      signal: AbortSignal.timeout(120_000),
    })
    if (!res.ok) return null
    return parseMcpScraperExtras(await res.json())
  } catch {
    return null
  }
}
```

- [ ] **Step 5: Run to verify they pass**

Run: `npx jest src/lib/blog/research src/lib/serp`
Expected: PASS.

- [ ] **Step 6: Stage**

`git add src/lib/blog/research src/lib/serp`

---

### Task 5: GSC current rank per keyword

**Files:**
- Modify: `src/lib/blog/topics.ts` (append)
- Test: `src/lib/blog/__tests__/topics.test.ts` (append)

**Interfaces:**
- Produces: `export async function fetchQueryPositions(magnetClientId: number, keywords: string[]): Promise<Map<string, number>>` (keys lowercased; values rounded to 1 decimal).

- [ ] **Step 1: Write the failing test** (append; reuse the file's existing `magnetQuery` mock. If the file has none, add `jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn(), isMagnetConfigured: () => true }))` at the top and import `magnetQuery`.)

```ts
import { fetchQueryPositions } from "@/lib/blog/topics";

it("returns 90-day GSC average positions for exact queries", async () => {
  (magnetQuery as jest.Mock).mockResolvedValueOnce([{ query: "roof leak mesa", position: "7.46" }]);
  const m = await fetchQueryPositions(7, ["Roof Leak Mesa", "other"]);
  expect(m.get("roof leak mesa")).toBe(7.5);
  expect(m.has("other")).toBe(false);
  expect((magnetQuery as jest.Mock).mock.calls.at(-1)[1]).toEqual([7, ["roof leak mesa", "other"]]);
});
```

- [ ] **Step 2: Run, verify FAIL** (`fetchQueryPositions is not a function`)

Run: `npx jest src/lib/blog/__tests__/topics.test.ts`

- [ ] **Step 3: Implement** (append to `topics.ts`)

```ts
/** kw-weakness-finder "Current Rank": the client's 90-day GSC average position for each exact query. */
export async function fetchQueryPositions(magnetClientId: number, keywords: string[]): Promise<Map<string, number>> {
  const qs = [...new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))];
  if (qs.length === 0) return new Map();
  const rows = await magnetQuery<{ query: string; position: string | number }>(
    `SELECT lower(query) AS query,
            SUM(position * impressions)::float / NULLIF(SUM(impressions), 0) AS position
       FROM google_search_console
      WHERE id_client = $1
        AND date >= CURRENT_DATE - INTERVAL '90 days'
        AND lower(query) = ANY($2)
      GROUP BY lower(query)`,
    [magnetClientId, qs]
  );
  return new Map(
    rows.filter((r) => r.position !== null).map((r) => [r.query, Math.round(Number(r.position) * 10) / 10])
  );
}
```

- [ ] **Step 4: Run, verify PASS.** Run: `npx jest src/lib/blog/__tests__/topics.test.ts`

- [ ] **Step 5: Stage** `git add src/lib/blog/topics.ts src/lib/blog/__tests__/topics.test.ts`

---

### Task 6: Run modes in `blog_run_context` + social paused

**Files:**
- Modify: `src/lib/blog/constants.ts` (add `SOCIAL_ENABLED`)
- Modify: `src/lib/blog/context.ts` (whole `BlogContext` type + `buildBlogContext`)
- Test: `src/lib/blog/__tests__/context.test.ts` (rewrite the topic tests)

**Interfaces:**
- Consumes: `fetchStrikingQueries` (topics.ts), `locationNameFor` (Task 4), schema fields (Task 2).
- Produces (replaces the old `topic` union):
  ```ts
  export type BlogMode = "RESEARCH" | "WRITE";
  export type WriteTopic = {
    id: string; source: "QUEUED" | "RESEARCH"; topic: string; keyword: string | null; notes: string | null;
    angle: string | null; serpScore: number | null; currentRank: number | null;
    paa: string[]; aiOverview: { detected: boolean; citations: string[] } | null;
  };
  export type ResearchInputs = {
    seedTopic: string | null; location: string | null;
    gscQueries: { query: string; impressions: number; position: number }[];
    publishedKeywords: string[]; rejectNote: string | null;
  };
  // BlogContext gains: mode: BlogMode | null; topic: WriteTopic | null; research: ResearchInputs | null;
  // blocked reasons: "NOT_DUE" | "AWAITING_KEYWORD_APPROVAL" | "NO_APPROVED_KEYWORD" | setup text
  ```
  Mode rules (spec §4 "When it runs"):
  1. manual run (fresh `manualRequestedAt`): `manualMode === "RESEARCH"` → RESEARCH (blocked `AWAITING_KEYWORD_APPROVAL` if one is pending); otherwise WRITE (blocked `NO_APPROVED_KEYWORD` when the queue is empty).
  2. scheduled: not due → `NOT_DUE`; queued topic → WRITE; pending research → `AWAITING_KEYWORD_APPROVAL`; else RESEARCH.

- [ ] **Step 1: Add the constant** to `constants.ts`:

```ts
/** Social posting is paused while the blog pipeline is aligned with the skills (spec §9). */
export const SOCIAL_ENABLED = false;
```

- [ ] **Step 2: Rewrite the context tests**

In `context.test.ts`:
- Add `jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: () => true, magnetQuery: jest.fn() }));` so the test doesn't depend on env.
- Add `blogKeywordResearch: { findFirst: jest.fn() }` to the prisma mock, and `fetchStrikingQueries: jest.fn()` to the topics mock (replace `suggestTopics`).
- In `beforeEach`: `db.blogKeywordResearch.findFirst.mockResolvedValue(null)`, `(fetchStrikingQueries as jest.Mock).mockResolvedValue([{ query: "ac repair tampa", impressions: 120, position: 8.2 }])`, and `db.blogPost.findMany.mockResolvedValue([{ title: "Old", wpUrl: "https://acme.com/old/", keyword: "old kw" }])`.
- Replace the "builds the full context with agent suggestions" and "uses the oldest queued topic first" tests with:

```ts
it("researches when nothing is queued (scheduled, due)", async () => {
  const c = await buildBlogContext("cla", now);
  expect(c.blocked).toBeNull();
  expect(c.mode).toBe("RESEARCH");
  expect(c.topic).toBeNull();
  expect(c.research).toEqual({
    seedTopic: null,
    location: "Tampa,Florida,United States",
    gscQueries: [{ query: "ac repair tampa", impressions: 120, position: 8.2 }],
    publishedKeywords: ["old kw"],
    rejectNote: null,
  });
  expect(c.channels).toEqual([]); // social paused
});

it("waits while a keyword list is awaiting approval", async () => {
  db.blogKeywordResearch.findFirst.mockResolvedValueOnce({ status: "PENDING_APPROVAL", rejectNote: null });
  expect((await buildBlogContext("cla", now)).blocked).toBe("AWAITING_KEYWORD_APPROVAL");
});

it("writes from the oldest queued topic with its research", async () => {
  db.blogTopic.findFirst.mockResolvedValue({
    id: "t1", source: "RESEARCH", topic: "Why Your AC Breaker Keeps Tripping", keyword: "ac breaker keeps tripping",
    notes: "forum:2", angle: "problem-solution", serpScore: 72, currentRank: 14.2, paa: ["Why?"], aiOverview: null,
  });
  const c = await buildBlogContext("cla", now);
  expect(c.mode).toBe("WRITE");
  expect(c.topic).toMatchObject({ id: "t1", source: "RESEARCH", angle: "problem-solution", serpScore: 72, paa: ["Why?"] });
  expect(c.research).toBeNull();
});

it("a manual Create post with an empty queue asks for research first", async () => {
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, manualRequestedAt: new Date(now.getTime() - 1000), manualMode: "WRITE" });
  expect((await buildBlogContext("cla", now)).blocked).toBe("NO_APPROVED_KEYWORD");
});

it("a manual research run uses the seed topic even when a topic is queued", async () => {
  db.blogTopic.findFirst.mockResolvedValue({ id: "t1", source: "QUEUED", topic: "x", keyword: null, notes: null, angle: null, serpScore: null, currentRank: null, paa: null, aiOverview: null });
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({
    ...cfg, nextDueAt: new Date("2026-12-01T00:00:00Z"), manualRequestedAt: new Date(now.getTime() - 1000), manualMode: "RESEARCH", manualSeedTopic: "duct cleaning",
  });
  const c = await buildBlogContext("cla", now);
  expect(c.mode).toBe("RESEARCH");
  expect(c.research?.seedTopic).toBe("duct cleaning");
});

it("passes the last rejection note to the next research run", async () => {
  db.blogKeywordResearch.findFirst.mockResolvedValueOnce({ status: "REJECTED", rejectNote: "Focus on commercial" });
  expect((await buildBlogContext("cla", now)).research?.rejectNote).toBe("Focus on commercial");
});
```

- [ ] **Step 3: Run, verify FAIL.** Run: `npx jest src/lib/blog/__tests__/context.test.ts`

- [ ] **Step 4: Implement in `context.ts`**

Replace the `topic` field and its type in `BlogContext` with:

```ts
  mode: BlogMode | null;
  topic: WriteTopic | null;
  research: ResearchInputs | null;
```

and add the exported `BlogMode`, `WriteTopic`, `ResearchInputs` types from the Interfaces block. Imports become:

```ts
import { fetchStrikingQueries } from "@/lib/blog/topics";
import { locationNameFor } from "@/lib/blog/research/serp";
import { CHANNEL_LIMITS, SOCIAL_ENABLED } from "@/lib/blog/constants";
import { isMagnetConfigured } from "@/lib/magnet/db";
```

(drop the `suggestTopics` / `TopicSuggestion` import). In `base`: `mode: null, topic: null, research: null,` and
`channels: SOCIAL_ENABLED ? config.channels.map((channel) => ({ channel, maxChars: CHANNEL_LIMITS[channel] })) : [],`.

Replace the `if (!base.manual && !isDue(...)) return block("NOT_DUE");` line and everything from the `Promise.all` down to the `return` with:

```ts
  if (!base.manual && !isDue(config.nextDueAt, now)) return block("NOT_DUE");
  // WordPress is optional: without it the post is kept in MagnetOS.
  const creds = getBlogWpCreds(config);
  if (!base.domain) return block("No website on the client record (Clients page)");
  if (base.services.length === 0) return block("No services on the client record (Clients page → services)");

  const siteUrl = `https://${base.domain}`; // redirects (www, http) are followed
  const [queued, lastResearch, wpPosts, ownPosts, photoCfg, sitePages] = await Promise.all([
    prisma.blogTopic.findFirst({
      where: { clientAccountId, status: "QUEUED" },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: {
        id: true, source: true, topic: true, keyword: true, notes: true, angle: true,
        serpScore: true, currentRank: true, paa: true, aiOverview: true,
      },
    }),
    prisma.blogKeywordResearch.findFirst({
      where: { clientAccountId },
      orderBy: { createdAt: "desc" },
      select: { status: true, rejectNote: true },
    }),
    creds ? wpListPosts(creds, 50).catch(() => []) : wpPublicList(siteUrl, "posts").catch(() => []),
    prisma.blogPost.findMany({
      where: { clientAccountId, status: { not: "REJECTED" } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { title: true, wpUrl: true, keyword: true },
    }),
    prisma.photoAutomationConfig.findUnique({ where: { clientAccountId }, select: { optimizedFolderId: true } }),
    wpPublicList(siteUrl, "pages").catch(() => []),
  ]);

  const pending = lastResearch?.status === "PENDING_APPROVAL";
  const manualMode = base.manual ? (config.manualMode === "RESEARCH" ? "RESEARCH" : "WRITE") : null;
  let mode: BlogMode;
  if (manualMode === "RESEARCH") {
    if (pending) return block("AWAITING_KEYWORD_APPROVAL");
    mode = "RESEARCH";
  } else if (queued) mode = "WRITE";
  else if (manualMode === "WRITE") return block("NO_APPROVED_KEYWORD");
  else if (pending) return block("AWAITING_KEYWORD_APPROVAL");
  else mode = "RESEARCH";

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

  const asList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const topic: WriteTopic | null =
    mode === "WRITE" && queued
      ? {
          id: queued.id,
          source: queued.source === "RESEARCH" ? "RESEARCH" : "QUEUED",
          topic: queued.topic,
          keyword: queued.keyword,
          notes: queued.notes,
          angle: queued.angle,
          serpScore: queued.serpScore,
          currentRank: queued.currentRank,
          paa: asList(queued.paa),
          aiOverview: (queued.aiOverview as WriteTopic["aiOverview"]) ?? null,
        }
      : null;

  let research: ResearchInputs | null = null;
  if (mode === "RESEARCH") {
    const gscQueries =
      client.magnetClientId && isMagnetConfigured()
        ? await fetchStrikingQueries(client.magnetClientId).catch(() => [])
        : [];
    research = {
      seedTopic: base.manual ? config.manualSeedTopic ?? null : null,
      location: config.location ?? locationNameFor(base.areas[0]),
      gscQueries: gscQueries.slice(0, 15),
      publishedKeywords: [...new Set(ownPosts.map((p) => p.keyword).filter(Boolean))].slice(0, 100),
      rejectNote: lastResearch?.status === "REJECTED" ? lastResearch.rejectNote ?? null : null,
    };
  }

  // Read-only: the Photo Optimization automation owns this folder.
  const photos =
    mode === "WRITE" && photoCfg?.optimizedFolderId
      ? (await listImagesRecursive(photoCfg.optimizedFolderId, null, 0).catch(() => []))
          .slice(0, MAX_PHOTOS)
          .map((f) => ({ driveFileId: f.id, name: f.name }))
      : [];

  return { ...base, mode, topic, research, recentPosts, sitePages, photos };
```

- [ ] **Step 5: Run, verify PASS.** Run: `npx jest src/lib/blog/__tests__/context.test.ts`. Then `npx tsc --noEmit`. Expected errors only in `submit.ts` (`ctx.topic.source`), fixed in Task 10. Don't fix them here.

- [ ] **Step 6: Stage** `git add src/lib/blog/constants.ts src/lib/blog/context.ts src/lib/blog/__tests__/context.test.ts`

---

### Task 7: SEO board task helpers

**Files:**
- Create: `src/lib/blog/board.ts`
- Test: `src/lib/blog/__tests__/board.test.ts`

**Interfaces:**
- Consumes: `createSubproject` (`src/lib/subprojects/create.ts`).
- Produces:
  ```ts
  export type ColumnKind = "first" | "review" | "done";
  export function pickColumn<T extends { name: string; position: number }>(columns: T[], kind: ColumnKind): T | null;
  export async function ensureContentBoard(projectId: string): Promise<{ subprojectId: string; columns: { id: string; name: string; position: number }[] }>;
  export async function createBoardTask(input: {
    projectId: string; title: string; description: string; column: ColumnKind; dueDate?: Date | null; subtasks?: string[];
  }): Promise<string>; // task id
  ```

- [ ] **Step 1: Write the failing test** (pure part)

```ts
import { pickColumn } from "@/lib/blog/board";

const cols = [
  { name: "To Do", position: 0 },
  { name: "In Review", position: 1 },
  { name: "Completed", position: 2 },
];

it("picks the review, done and first columns by name", () => {
  expect(pickColumn(cols, "review")?.name).toBe("In Review");
  expect(pickColumn(cols, "done")?.name).toBe("Completed");
  expect(pickColumn(cols, "first")?.name).toBe("To Do");
});

it("falls back to the first column when there is no review column", () => {
  expect(pickColumn([{ name: "Backlog", position: 3 }, { name: "Doing", position: 1 }], "review")?.name).toBe("Doing");
});

it("returns null for done when no column means done", () => {
  expect(pickColumn([{ name: "To Do", position: 0 }], "done")).toBeNull();
});
```

- [ ] **Step 2: Run, verify FAIL.** Run: `npx jest src/lib/blog/__tests__/board.test.ts`

- [ ] **Step 3: Implement**

```ts
// MagnetOS tasks for the blog pipeline (kw-weakness-finder Step 9, blog-pipeline
// Steps 6 and Part 2 Step 6) on the client's SEO board.
import prisma from "@/lib/prisma";
import { createSubproject } from "@/lib/subprojects/create";

export type ColumnKind = "first" | "review" | "done";
const DONE = /^(done|completed|complete|closed)$/i;

export function pickColumn<T extends { name: string; position: number }>(columns: T[], kind: ColumnKind): T | null {
  const sorted = [...columns].sort((a, b) => a.position - b.position);
  if (kind === "done") return sorted.find((c) => DONE.test(c.name.trim())) ?? null;
  if (kind === "review") return sorted.find((c) => /review/i.test(c.name)) ?? sorted[0] ?? null;
  return sorted[0] ?? null;
}

/** The project's SEO board (first subproject whose name contains "SEO"), else a "Blog & Content" board. */
export async function ensureContentBoard(projectId: string) {
  const subs = await prisma.subproject.findMany({
    where: { projectId, name: { contains: "seo", mode: "insensitive" } },
    orderBy: { position: "asc" },
    select: { id: true },
    take: 1,
  });
  const subprojectId = subs[0]?.id ?? (await createSubproject({ projectId, name: "Blog & Content" })).subprojectId;
  const columns = await prisma.column.findMany({
    where: { subprojectId },
    select: { id: true, name: true, position: true },
    orderBy: { position: "asc" },
  });
  return { subprojectId, columns };
}

export async function createBoardTask(input: {
  projectId: string;
  title: string;
  description: string;
  column: ColumnKind;
  dueDate?: Date | null;
  subtasks?: string[];
}): Promise<string> {
  const project = await prisma.project.findUniqueOrThrow({ where: { id: input.projectId }, select: { ownerId: true } });
  const { subprojectId, columns } = await ensureContentBoard(input.projectId);
  const column = pickColumn(columns, input.column) ?? pickColumn(columns, "first");
  if (!column) throw new Error("The SEO board has no columns");
  const last = await prisma.task.findFirst({ where: { columnId: column.id }, orderBy: { position: "desc" }, select: { position: true } });
  const task = await prisma.task.create({
    data: {
      title: input.title,
      description: input.description,
      projectId: input.projectId,
      subprojectId,
      columnId: column.id,
      creatorId: project.ownerId,
      position: (last?.position ?? -1) + 1,
      dueDate: input.dueDate ?? null,
    },
    select: { id: true },
  });
  if (input.subtasks?.length)
    await prisma.subtask.createMany({ data: input.subtasks.map((title, position) => ({ taskId: task.id, title, position })) });
  return task.id;
}
```

- [ ] **Step 4: Run, verify PASS.** Run: `npx jest src/lib/blog/__tests__/board.test.ts`. Also check `createSubproject`'s input type accepts `{ projectId, name }` (`src/lib/subprojects/create.ts`). If it requires more fields, pass them per its signature.

- [ ] **Step 5: Stage** `git add src/lib/blog/board.ts src/lib/blog/__tests__/board.test.ts`

---

### Task 8: SEO sheet "Blogs" tab (Sheets API)

**Files:**
- Create: `src/lib/google/sheets.ts`
- Create: `src/lib/blog/sheet.ts`
- Test: `src/lib/blog/__tests__/sheet.test.ts`

**Interfaces:**
- Consumes: `getGoogleOAuthClient` (Task 1), `ResearchRow`, `signalsLabel` (Task 3).
- Produces:
  ```ts
  // sheets.ts
  export function getSheetsClient(): sheets_v4.Sheets | null;
  // sheet.ts
  export const BLOGS_TAB = "Blogs";
  export const BLOGS_HEADER: string[]; // 10 columns, skill order
  export const BLOGS_TITLE = "Content Marketing — Blog Topic Research & Production Tracker";
  export const TIER_STATUS: Record<"TIER_1" | "TIER_2", string>;
  export function keywordSheetRow(row: ResearchRow, whyGood: string): string[];
  export function formatRequests(sheetId: number): sheets_v4.Schema$Request[];
  export async function ensureBlogsTab(spreadsheetId: string): Promise<{ created: boolean }>;
  export async function appendBlogRows(spreadsheetId: string, rows: string[][]): Promise<number>; // first row number (1-based)
  export function extractSheetId(input: string): string | null; // URL or bare id
  export function sheetUrl(spreadsheetId: string): string;
  ```

- [ ] **Step 1: Write the failing tests** (pure builders)

```ts
import { BLOGS_HEADER, keywordSheetRow, formatRequests, extractSheetId } from "@/lib/blog/sheet";
import type { ResearchRow } from "@/lib/blog/research/score";

const row: ResearchRow = {
  keyword: "ac breaker keeps tripping",
  workingTitle: "Why Your AC Breaker Keeps Tripping (and What to Do)",
  score: 72,
  signals: { forum: 2, social: 1, directory: 0, weakTitle: 3, nonAuth: 1 },
  tier: "TIER_1",
  angle: "problem-solution",
  currentRank: 14.2,
  paa: [],
  aiOverview: null,
  serpTop: [],
};

it("has the skill's 10 Blogs columns in order", () => {
  expect(BLOGS_HEADER).toEqual([
    "Title / Topic", "Target Keyword", "Content Angle", "SERP Score", "Current Rank", "Status",
    "Live URL", "Published Date", "Word Count", "Notes",
  ]);
});

it("maps a research row onto the Blogs columns, leaving production columns blank", () => {
  expect(keywordSheetRow(row, "Reddit + Yelp in the top 5")).toEqual([
    "Why Your AC Breaker Keeps Tripping (and What to Do)",
    "ac breaker keeps tripping",
    "problem-solution",
    "72",
    "14.2",
    "Idea — Tier 1",
    "",
    "",
    "",
    "Reddit + Yelp in the top 5 (forum:2 social:1 title:3 small:1)",
  ]);
});

it("formats title + header rows, freezes 3 rows, sets the skill's widths", () => {
  const reqs = formatRequests(987654);
  const widths = reqs.filter((r) => r.updateDimensionProperties).map((r) => r.updateDimensionProperties!.properties!.pixelSize);
  expect(widths).toEqual([280, 200, 140, 90, 100, 140, 250, 120, 100, 300]);
  expect(reqs.some((r) => r.updateSheetProperties?.properties?.gridProperties?.frozenRowCount === 3)).toBe(true);
  const header = reqs.find((r) => r.repeatCell?.range?.startRowIndex === 2)!;
  expect(header.repeatCell!.cell!.userEnteredFormat!.backgroundColor).toEqual({ red: 0.043, green: 0.325, blue: 0.58 });
});

it("extracts a spreadsheet id from a URL or a bare id", () => {
  expect(extractSheetId("https://docs.google.com/spreadsheets/d/1AbC_d-9/edit#gid=0")).toBe("1AbC_d-9");
  expect(extractSheetId("1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789");
  expect(extractSheetId("not a sheet")).toBeNull();
});
```

- [ ] **Step 2: Run, verify FAIL.** Run: `npx jest src/lib/blog/__tests__/sheet.test.ts`

- [ ] **Step 3: Implement `src/lib/google/sheets.ts`**

```ts
import { google, sheets_v4 } from "googleapis";
import { getGoogleOAuthClient } from "@/lib/google-drive";

/** Google Sheets client on MagnetOS's Google OAuth token. null = not configured. */
export function getSheetsClient(): sheets_v4.Sheets | null {
  const auth = getGoogleOAuthClient();
  return auth ? google.sheets({ version: "v4", auth }) : null;
}
```

- [ ] **Step 4: Implement `src/lib/blog/sheet.ts`**

```ts
// The client's main SEO sheet, "Blogs" tab: kw-weakness-finder Step 8 (the unified
// topic-research + production tracker; blog-pipeline's "Blog" tab is the retired name).
// Strings copied verbatim from the skill, em dashes included.
import type { sheets_v4 } from "googleapis";
import { getSheetsClient } from "@/lib/google/sheets";
import { signalsLabel, type ResearchRow } from "@/lib/blog/research/score";

export const BLOGS_TAB = "Blogs";
export const BLOGS_TITLE = "Content Marketing — Blog Topic Research & Production Tracker";
export const BLOGS_HEADER = [
  "Title / Topic", "Target Keyword", "Content Angle", "SERP Score", "Current Rank", "Status",
  "Live URL", "Published Date", "Word Count", "Notes",
];
export const TIER_STATUS = { TIER_1: "Idea — Tier 1", TIER_2: "Idea — Tier 2 (Entity Stack)" } as const;
const WIDTHS = [280, 200, 140, 90, 100, 140, 250, 120, 100, 300];
const BLUE = { red: 0.043, green: 0.325, blue: 0.58 };
const WHITE = { red: 1, green: 1, blue: 1 };
const PREFERRED_SHEET_ID = 987654;

export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`;

export function extractSheetId(input: string): string | null {
  const s = input.trim();
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  return /^[a-zA-Z0-9_-]{25,}$/.test(s) ? s : null;
}

export function keywordSheetRow(row: ResearchRow, whyGood: string): string[] {
  const status = row.tier === "TIER_2" ? TIER_STATUS.TIER_2 : TIER_STATUS.TIER_1;
  return [
    row.workingTitle,
    row.keyword,
    row.angle ?? "",
    String(row.score),
    row.currentRank === null ? "" : String(row.currentRank),
    status,
    "",
    "",
    "",
    `${whyGood} (${signalsLabel(row.signals)})`,
  ];
}

export function formatRequests(sheetId: number): sheets_v4.Schema$Request[] {
  const band = (row: number): sheets_v4.Schema$Request => ({
    repeatCell: {
      range: { sheetId, startRowIndex: row, endRowIndex: row + 1, startColumnIndex: 0, endColumnIndex: 10 },
      cell: { userEnteredFormat: { backgroundColor: BLUE, textFormat: { bold: true, foregroundColor: WHITE }, wrapStrategy: "WRAP" } },
      fields: "userEnteredFormat(backgroundColor,textFormat,wrapStrategy)",
    },
  });
  return [
    band(0),
    band(2),
    { updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: 3 } }, fields: "gridProperties.frozenRowCount" } },
    ...WIDTHS.map((pixelSize, i) => ({
      updateDimensionProperties: {
        range: { sheetId, dimension: "COLUMNS", startIndex: i, endIndex: i + 1 },
        properties: { pixelSize },
        fields: "pixelSize",
      },
    })),
    {
      repeatCell: {
        range: { sheetId, startRowIndex: 3, endRowIndex: 1000, startColumnIndex: 0, endColumnIndex: 10 },
        cell: { userEnteredFormat: { wrapStrategy: "WRAP", verticalAlignment: "TOP" } },
        fields: "userEnteredFormat(wrapStrategy,verticalAlignment)",
      },
    },
  ];
}

function client(): sheets_v4.Sheets {
  const s = getSheetsClient();
  if (!s) throw new Error("Google isn't configured (GMAIL_* OAuth env)");
  return s;
}

/** Creates the Blogs tab with the skill's 3-call sequence when missing. Never touches an existing tab. */
export async function ensureBlogsTab(spreadsheetId: string): Promise<{ created: boolean }> {
  const sheets = client();
  const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets.properties(sheetId,title)" });
  const tabs = (meta.data.sheets ?? []).map((s) => s.properties!);
  if (tabs.some((t) => t.title === BLOGS_TAB)) return { created: false };
  const used = new Set(tabs.map((t) => t.sheetId));
  const sheetId = used.has(PREFERRED_SHEET_ID) ? PREFERRED_SHEET_ID + Math.floor(Math.random() * 10000) + 1 : PREFERRED_SHEET_ID;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: { requests: [{ addSheet: { properties: { sheetId, title: BLOGS_TAB } } }] },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `'${BLOGS_TAB}'!A1:J3`,
    valueInputOption: "RAW",
    requestBody: { values: [[BLOGS_TITLE], [], BLOGS_HEADER] },
  });
  await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: formatRequests(sheetId) } });
  return { created: true };
}

/** Appends below the last row with data (never overwrites). Returns the first written row number. */
export async function appendBlogRows(spreadsheetId: string, rows: string[][]): Promise<number> {
  if (rows.length === 0) return 0;
  const sheets = client();
  const existing = await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${BLOGS_TAB}'!A:J` });
  const start = Math.max((existing.data.values ?? []).length + 1, 4);
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `'${BLOGS_TAB}'!A${start}:J${start + rows.length - 1}`,
    valueInputOption: "RAW",
    requestBody: { values: rows },
  });
  return start;
}
```

- [ ] **Step 5: Run, verify PASS.** Run: `npx jest src/lib/blog/__tests__/sheet.test.ts`

- [ ] **Step 6: Stage** `git add src/lib/google src/lib/blog/sheet.ts src/lib/blog/__tests__/sheet.test.ts`

---

### Task 9: `blog_research_submit` (score + store + Discord)

**Files:**
- Create: `src/lib/blog/research/submit.ts`
- Modify: `src/lib/blog/mcp-tools.ts`
- Test: `src/lib/blog/research/__tests__/submit.test.ts`

**Interfaces:**
- Consumes: `buildBlogContext` (Task 6), `fetchOrganicTop10` (Task 4), `mcpScraperExtras` (Task 4), `fetchQueryPositions` (Task 5), `scoreSerp`/`tierOf`/`angleOf`/`summarizeResearch`/`formatResearchTable` (Task 3), `isDataForSeoConfigured`, `notifyDiscord`.
- Produces:
  ```ts
  export type ResearchCandidate = { keyword: string; workingTitle: string };
  export async function submitKeywordResearch(input: { clientAccountId: string; candidates: ResearchCandidate[]; notes?: string | null }):
    Promise<{ headline: string; researchId: string; table: string; summary: ResearchSummary }>;
  ```

- [ ] **Step 1: Write the failing tests**

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    blogKeywordResearch: { findFirst: jest.fn(), create: jest.fn() },
    blogAutomationConfig: { updateMany: jest.fn() },
  },
}));
jest.mock("@/lib/blog/context", () => ({ buildBlogContext: jest.fn() }));
jest.mock("@/lib/blog/research/serp", () => ({ fetchOrganicTop10: jest.fn() }));
jest.mock("@/lib/serp/providers/mcp-scraper", () => ({ mcpScraperExtras: jest.fn() }));
jest.mock("@/lib/blog/topics", () => ({ fetchQueryPositions: jest.fn() }));
jest.mock("@/lib/dataforseo/client", () => ({ isDataForSeoConfigured: () => true }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));

import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { fetchOrganicTop10 } from "@/lib/blog/research/serp";
import { mcpScraperExtras } from "@/lib/serp/providers/mcp-scraper";
import { fetchQueryPositions } from "@/lib/blog/topics";
import { notifyDiscord } from "@/lib/notifications/discord";
import { submitKeywordResearch } from "@/lib/blog/research/submit";
import { BlogSubmitError } from "@/lib/blog/validate";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const ctx = {
  blocked: null, mode: "RESEARCH", manual: true, clientName: "Acme Air",
  research: { seedTopic: null, location: "Tampa,Florida,United States", gscQueries: [], publishedKeywords: [], rejectNote: null },
};
const cands = Array.from({ length: 10 }, (_, i) => ({ keyword: `ac repair topic ${i} tampa`, workingTitle: `AC Repair Topic ${i} in Tampa` }));

beforeEach(() => {
  jest.clearAllMocks();
  (buildBlogContext as jest.Mock).mockResolvedValue(ctx);
  db.clientAccount.findUnique.mockResolvedValue({ magnetClientId: 7 });
  db.blogKeywordResearch.findFirst.mockResolvedValue(null);
  db.blogKeywordResearch.create.mockResolvedValue({ id: "r1" });
  (fetchOrganicTop10 as jest.Mock).mockResolvedValue({
    location: "Tampa,Florida,United States",
    rows: [
      { position: 1, domain: "reddit.com", title: "x", url: "https://reddit.com/a" },
      { position: 2, domain: "quora.com", title: "y", url: "https://quora.com/b" },
      { position: 3, domain: "yelp.com", title: "z", url: "https://yelp.com/c" },
    ],
  });
  (mcpScraperExtras as jest.Mock).mockResolvedValue({ paa: ["Q?"], aiOverview: { detected: true, citations: [] } });
  (fetchQueryPositions as jest.Mock).mockResolvedValue(new Map([["ac repair topic 0 tampa", 12.3]]));
});

it("scores every candidate, stores the run, clears the manual flag, posts to Discord", async () => {
  const out = await submitKeywordResearch({ clientAccountId: "cla", candidates: cands });
  const data = db.blogKeywordResearch.create.mock.calls[0][0].data;
  expect(data.rows).toHaveLength(10);
  expect(data.rows[0]).toMatchObject({ keyword: "ac repair topic 0 tampa", score: 85, tier: "TIER_1", currentRank: 12.3, paa: ["Q?"] });
  expect(data.location).toBe("Tampa,Florida,United States");
  expect(db.blogAutomationConfig.updateMany).toHaveBeenCalledWith({
    where: { clientAccountId: "cla" },
    data: { manualRequestedAt: null, manualMode: null, manualSeedTopic: null },
  });
  expect(notifyDiscord).toHaveBeenCalledWith("blog-syndication", expect.anything());
  expect(out.headline).toMatch(/^RESEARCH: 10 Tier 1 keywords awaiting approval/);
  expect(out.table).toMatch(/^KEYWORD/);
});

it("rejects fewer than 10 or more than 15 distinct candidates", async () => {
  await expect(submitKeywordResearch({ clientAccountId: "cla", candidates: cands.slice(0, 9) })).rejects.toThrow(/10-15/);
  const dup = [...cands.slice(0, 9), { ...cands[0], keyword: cands[0].keyword.toUpperCase() }];
  await expect(submitKeywordResearch({ clientAccountId: "cla", candidates: dup })).rejects.toThrow(/10-15/);
});

it("refuses in WRITE mode and while a list is pending", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValueOnce({ ...ctx, mode: "WRITE" });
  await expect(submitKeywordResearch({ clientAccountId: "cla", candidates: cands })).rejects.toThrow(BlogSubmitError);
  db.blogKeywordResearch.findFirst.mockResolvedValueOnce({ id: "old" });
  await expect(submitKeywordResearch({ clientAccountId: "cla", candidates: cands })).rejects.toThrow(/already waiting/);
});

it("marks a keyword skipped when the SERP call returns nothing", async () => {
  (fetchOrganicTop10 as jest.Mock).mockResolvedValueOnce({ location: "Tampa,Florida,United States", rows: [] });
  await submitKeywordResearch({ clientAccountId: "cla", candidates: cands });
  const first = db.blogKeywordResearch.create.mock.calls[0][0].data.rows[0];
  expect(first).toMatchObject({ tier: "SKIP", skipped: "no SERP results", angle: null });
});
```

- [ ] **Step 2: Run, verify FAIL.** Run: `npx jest src/lib/blog/research/__tests__/submit.test.ts`

- [ ] **Step 3: Implement `src/lib/blog/research/submit.ts`**

```ts
// kw-weakness-finder Steps 3-7: MagnetOS scores the agent's candidates against the
// live SERP, stores the table, and asks the team to APPROVE (Tools → Content → Keywords).
import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { BlogSubmitError } from "@/lib/blog/validate";
import { fetchOrganicTop10 } from "@/lib/blog/research/serp";
import { mcpScraperExtras } from "@/lib/serp/providers/mcp-scraper";
import { fetchQueryPositions } from "@/lib/blog/topics";
import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import { notifyDiscord } from "@/lib/notifications/discord";
import {
  scoreSerp, tierOf, angleOf, summarizeResearch, formatResearchTable,
  type ResearchRow, type ResearchSummary,
} from "@/lib/blog/research/score";

export type ResearchCandidate = { keyword: string; workingTitle: string };
const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").replace(/\s+/g, " ").trim();
const CONCURRENCY = 3;

async function mapLimit<T, R>(items: T[], fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

export async function submitKeywordResearch(input: {
  clientAccountId: string;
  candidates: ResearchCandidate[];
  notes?: string | null;
}): Promise<{ headline: string; researchId: string; table: string; summary: ResearchSummary }> {
  const ctx = await buildBlogContext(input.clientAccountId);
  if (ctx.blocked) throw new BlogSubmitError(ctx.blocked);
  if (ctx.mode !== "RESEARCH" || !ctx.research)
    throw new BlogSubmitError("This run is for writing (an approved keyword is queued). Use blog_submit.");
  if (!isDataForSeoConfigured()) throw new BlogSubmitError("DataForSEO isn't configured (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD)");

  const seen = new Set<string>();
  const candidates = (input.candidates ?? [])
    .map((c) => ({ keyword: clean(c.keyword ?? "").toLowerCase(), workingTitle: clean(c.workingTitle ?? "") }))
    .filter((c) => c.keyword && !seen.has(c.keyword) && seen.add(c.keyword));
  const problems: string[] = [];
  if (candidates.length < 10 || candidates.length > 15)
    problems.push(`send 10-15 distinct candidate keywords (got ${candidates.length})`);
  for (const c of candidates) {
    if (c.keyword.length > 100) problems.push(`"${c.keyword.slice(0, 40)}…" is too long`);
    if (c.workingTitle.length < 10 || c.workingTitle.length > 90) problems.push(`working title for "${c.keyword}" must be 10-90 characters`);
  }
  if (problems.length) throw new BlogSubmitError(problems.join("; "));

  const pending = await prisma.blogKeywordResearch.findFirst({
    where: { clientAccountId: input.clientAccountId, status: "PENDING_APPROVAL" },
    select: { id: true },
  });
  if (pending) throw new BlogSubmitError("A keyword list is already waiting for approval for this client");

  const client = await prisma.clientAccount.findUnique({ where: { id: input.clientAccountId }, select: { magnetClientId: true } });
  const positions = client?.magnetClientId
    ? await fetchQueryPositions(client.magnetClientId, candidates.map((c) => c.keyword)).catch(() => new Map<string, number>())
    : new Map<string, number>();

  let locationUsed = ctx.research.location ?? "United States";
  const rows: ResearchRow[] = await mapLimit(candidates, async (c) => {
    const [serp, extras] = await Promise.all([
      fetchOrganicTop10(c.keyword, ctx.research!.location),
      mcpScraperExtras(c.keyword),
    ]);
    locationUsed = serp.location;
    const base = {
      keyword: c.keyword,
      workingTitle: c.workingTitle,
      currentRank: positions.get(c.keyword) ?? null,
      paa: extras?.paa ?? [],
      aiOverview: extras?.aiOverview ?? null,
      serpTop: serp.rows.slice(0, 5).map((r) => ({ domain: r.domain, title: r.title })),
    };
    if (serp.rows.length === 0)
      return { ...base, score: 0, signals: { forum: 0, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 }, tier: "SKIP", angle: null, skipped: "no SERP results" };
    const { score, signals } = scoreSerp(c.keyword, serp.rows);
    const tier = tierOf(score);
    return { ...base, score, signals, tier, angle: tier === "SKIP" ? null : angleOf(c.keyword) };
  });

  const summary = summarizeResearch(rows);
  const table = formatResearchTable(rows);
  const research = await prisma.blogKeywordResearch.create({
    data: {
      clientAccountId: input.clientAccountId,
      seedTopic: ctx.research.seedTopic,
      location: locationUsed,
      rows,
      summary,
      notes: input.notes?.trim() || null,
    },
    select: { id: true },
  });
  await prisma.blogAutomationConfig.updateMany({
    where: { clientAccountId: input.clientAccountId },
    data: { manualRequestedAt: null, manualMode: null, manualSeedTopic: null },
  });

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  await notifyDiscord("blog-syndication", {
    embeds: [
      {
        title: `Keyword research · ${ctx.clientName}`,
        description: [
          "```",
          table.slice(0, 3400),
          "```",
          `**${summary.tier1} Tier 1** · ${summary.tier2} Tier 2 · ${summary.skip} skip`,
          summary.top3.length ? `Publish first: ${summary.top3.join(", ")}` : "No Tier 1 keywords",
          ...summary.patterns.map((p) => `• ${p}`),
          `Approve in MagnetOS: ${appUrl}/tools/content?tab=keywords`,
        ].join("\n"),
      },
    ],
  });

  return {
    headline: `RESEARCH: ${summary.tier1} Tier 1 keywords awaiting approval for ${ctx.clientName}`,
    researchId: research.id,
    table,
    summary,
  };
}
```

> Check `notifyDiscord`'s embed type (`DiscordEmbed` in `src/lib/notifications/discord.ts`). If `title`/`description` differ, match it.

- [ ] **Step 4: Register the MCP tool** in `src/lib/blog/mcp-tools.ts`. Add the import `import { submitKeywordResearch, type ResearchCandidate } from "@/lib/blog/research/submit";` and, inside `registerBlogTools` after `blog_run_context`:

```ts
  server.tool(
    "blog_research_submit",
    "Blog & Social, RESEARCH mode (kw-weakness-finder): send 10-15 long-tail candidate keywords, each with a real working headline. MagnetOS scores each against the live Google top 10 (forums/social/directories/weak titles/small sites), assigns Tier 1/Tier 2/Skip + content angle, stores the table for the team to APPROVE, and returns it.",
    {
      clientAccountId: CLIENT,
      candidates: z
        .array(z.object({ keyword: z.string(), workingTitle: z.string().describe("A real headline, 10-90 characters") }))
        .describe("10-15 distinct long-tail keywords"),
      notes: z.string().optional().describe("How you chose the candidates (sources, what you excluded and why)"),
    },
    async (args) => {
      try {
        const r = await submitKeywordResearch(args as { clientAccountId: string; candidates: ResearchCandidate[]; notes?: string });
        return ok({ headline: r.headline, table: r.table, summary: r.summary });
      } catch (e) {
        return errOf(e);
      }
    }
  );
```

Also update the `blog_run_context` description to: `"Blog & Social: tells you the run's mode. RESEARCH = propose keywords (client services, areas, location, GSC near-ranking queries, published keywords, last rejection note, site pages) then call blog_research_submit. WRITE = the approved topic (keyword, angle, SERP score, People Also Ask, AI Overview), site pages, recent posts, phone, photos, then blog_submit. 'blocked' = NOT_DUE / AWAITING_KEYWORD_APPROVAL / NO_APPROVED_KEYWORD (stop) or a setup problem."`

- [ ] **Step 5: Run, verify PASS.** Run: `npx jest src/lib/blog`. If `mcp-tools.test.ts` asserts the tool list, add `"blog_research_submit"` to its expectation.

- [ ] **Step 6: Stage** `git add src/lib/blog/research src/lib/blog/mcp-tools.ts src/lib/blog/__tests__/mcp-tools.test.ts`

---

### Task 10: `blog_submit` writes only from an approved topic

**Files:**
- Modify: `src/lib/blog/submit.ts:76-78`, `:126-129`
- Test: `src/lib/blog/__tests__/submit.test.ts`

**Interfaces:**
- Consumes: `ctx.mode`, `ctx.topic: WriteTopic | null` (Task 6).
- Produces: `BlogPost.topicSource` = the topic's source (`QUEUED` | `RESEARCH`); `topicId` required.

- [ ] **Step 1: Update the tests.** In `submit.test.ts` change `ctx`:

```ts
  mode: "WRITE",
  topic: { id: "t1", source: "RESEARCH", topic: "AC repair signs", keyword: "ac repair tampa", notes: null, angle: "problem-solution", serpScore: 72, currentRank: null, paa: [], aiOverview: null },
```

and in the first test's `objectContaining` use `topicSource: "RESEARCH"`. Add:

```ts
it("refuses outside WRITE mode", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValueOnce({ ...ctx, mode: "RESEARCH", topic: null });
  await expect(submitBlogPost(input, now)).rejects.toThrow(/blog_research_submit/);
});
```

- [ ] **Step 2: Run, verify FAIL.** Run: `npx jest src/lib/blog/__tests__/submit.test.ts`

- [ ] **Step 3: Implement.** In `submit.ts` replace

```ts
  const queued = ctx.topic.source === "QUEUED" ? ctx.topic : null;
  if (input.topicId && (!queued || queued.id !== input.topicId))
    throw new BlogSubmitError("topicId doesn't match the queued topic from blog_run_context");
```

with

```ts
  if (ctx.mode !== "WRITE" || !ctx.topic)
    throw new BlogSubmitError("This run is keyword research: call blog_research_submit, not blog_submit");
  const queued = ctx.topic;
  if (input.topicId && queued.id !== input.topicId)
    throw new BlogSubmitError("topicId doesn't match the approved topic from blog_run_context");
```

and in `prisma.blogPost.create` data:

```ts
        topicId: queued.id,
        topicSource: queued.source,
        topic: queued.topic,
```

(`queued?.` → `queued.` in the later `blogTopic.updateMany` too).

- [ ] **Step 4: Run, verify PASS.** Run: `npx jest src/lib/blog`, then `npx tsc --noEmit` → clean.

- [ ] **Step 5: Stage** `git add src/lib/blog/submit.ts src/lib/blog/__tests__/submit.test.ts`

---

### Task 11: Server actions: run research, approve, reject, list, SEO sheet

**Files:**
- Create: `src/lib/blog/run.ts` (shared "run the skill for one client now")
- Create: `src/lib/blog/research/approve.ts`
- Create: `src/actions/blog-research.ts`
- Modify: `src/actions/blog.ts` (`createBlogPostNow` uses `run.ts` + sets `manualMode: "WRITE"`; `getBlogSettings` returns `seoSheetId`; new `findSeoSheet`)
- Modify: `src/lib/blog/config.ts` (`seoSheetId` in `BlogConfigInput`)
- Test: `src/lib/blog/research/__tests__/approve.test.ts`, `src/lib/blog/__tests__/config.test.ts` (append), `src/lib/blog/__tests__/seo-sheet.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // run.ts
  export async function runBlogSkillFor(clientAccountId: string, clientName: string): Promise<{ ok: boolean; summary: string; startedAt: Date }>;
  // research/approve.ts
  export async function approveResearch(id: string, keywords: string[], userId: string): Promise<{ topics: number; steps: { sheet: string; task: string } }>;
  export function rankSeoSheets(files: { id: string; name: string; parentName: string | null }[], brand: string): { id: string; name: string; folder: string | null }[];
  // actions/blog-research.ts ("use server")
  export async function listKeywordResearch(clientAccountId?: string);
  export async function runKeywordResearchNow(clientAccountId: string, seedTopic?: string): Promise<{ ok: boolean; message: string; researchId?: string }>;
  export async function approveKeywordResearch(id: string, keywords: string[]): Promise<{ ok: true; message: string } | { ok: false; error: string }>;
  export async function rejectKeywordResearch(id: string, note: string): Promise<{ ok: true } | { ok: false; error: string }>;
  // actions/blog.ts
  export async function findSeoSheet(clientAccountId: string): Promise<{ ok: true; candidates: { id: string; name: string; folder: string | null }[] } | { ok: false; error: string }>;
  ```

- [ ] **Step 1: Write the failing tests**

`src/lib/blog/__tests__/seo-sheet.test.ts`:

```ts
import { rankSeoSheets } from "@/lib/blog/research/approve";

it("prefers the brand-named sheet in an SEO folder and drops report/citation sheets", () => {
  const out = rankSeoSheets(
    [
      { id: "a", name: "Believe Plumbing - On-Page SEO", parentName: "SEO" },
      { id: "b", name: "Believe Plumbing - Citations", parentName: "SEO" },
      { id: "c", name: "Believe Plumbing/Big Red Plumbing.", parentName: "SEO" },
      { id: "d", name: "Believe Plumbing", parentName: "Old stuff" },
      { id: "e", name: "Believe Plumbing Report", parentName: "Reports" },
    ],
    "Believe Plumbing"
  );
  expect(out.map((f) => f.id)).toEqual(["c", "d"]);
});
```

`src/lib/blog/research/__tests__/approve.test.ts`:

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogKeywordResearch: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
    blogTopic: { aggregate: jest.fn(), create: jest.fn(), update: jest.fn() },
    blogAutomationConfig: { findUnique: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/blog/sheet", () => ({
  ...jest.requireActual("@/lib/blog/sheet"),
  ensureBlogsTab: jest.fn(),
  appendBlogRows: jest.fn(),
}));
jest.mock("@/lib/blog/board", () => ({ createBoardTask: jest.fn() }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));

import prisma from "@/lib/prisma";
import { ensureBlogsTab, appendBlogRows } from "@/lib/blog/sheet";
import { createBoardTask } from "@/lib/blog/board";
import { approveResearch } from "@/lib/blog/research/approve";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const mk = (keyword: string, score: number, tier: string) => ({
  keyword, workingTitle: `${keyword} title`, score, tier, angle: "how-to",
  signals: { forum: 1, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 }, currentRank: null, paa: ["Q?"], aiOverview: null, serpTop: [],
});

beforeEach(() => {
  jest.clearAllMocks();
  db.blogKeywordResearch.findUnique.mockResolvedValue({
    id: "r1", clientAccountId: "cla", status: "PENDING_APPROVAL",
    rows: [mk("k1", 80, "TIER_1"), mk("k2", 40, "TIER_2"), mk("k3", 10, "SKIP"), mk("k4", 70, "TIER_1")],
    summary: { tier1: 2, tier2: 1, skip: 1, top3: ["k1", "k4"], patterns: [] },
  });
  db.blogKeywordResearch.updateMany.mockResolvedValue({ count: 1 });
  db.blogTopic.aggregate.mockResolvedValue({ _max: { position: 4 } });
  db.blogTopic.create.mockImplementation(({ data }: { data: { keyword: string } }) => Promise.resolve({ id: `t-${data.keyword}` }));
  db.blogAutomationConfig.findUnique.mockResolvedValue({ seoSheetId: "sheet1" });
  db.clientAccount.findUnique.mockResolvedValue({ businessName: "Acme", project: { id: "p1" } });
  (appendBlogRows as jest.Mock).mockResolvedValue(12);
  (createBoardTask as jest.Mock).mockResolvedValue("task1");
});

it("queues Tier 1 only, logs Tier 1 + 2 to the Blogs tab, records a Done task", async () => {
  const out = await approveResearch("r1", ["k1", "k2", "k3", "k4"], "u1");
  expect(db.blogKeywordResearch.updateMany).toHaveBeenCalledWith({
    where: { id: "r1", status: "PENDING_APPROVAL" },
    data: expect.objectContaining({ status: "APPROVED", decidedById: "u1" }),
  });
  expect(db.blogTopic.create).toHaveBeenCalledTimes(2);
  expect(db.blogTopic.create.mock.calls[0][0].data).toMatchObject({
    clientAccountId: "cla", source: "RESEARCH", keyword: "k1", topic: "k1 title", position: 5, angle: "how-to", serpScore: 80, researchId: "r1", paa: ["Q?"],
  });
  expect(ensureBlogsTab).toHaveBeenCalledWith("sheet1");
  const rows = (appendBlogRows as jest.Mock).mock.calls[0][1];
  expect(rows.map((r: string[]) => r[1])).toEqual(["k1", "k2", "k4"]);
  expect(db.blogTopic.update).toHaveBeenCalledWith({ where: { id: "t-k1" }, data: { sheetRow: 12 } });
  expect(db.blogTopic.update).toHaveBeenCalledWith({ where: { id: "t-k4" }, data: { sheetRow: 14 } });
  expect(createBoardTask).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p1", column: "done" }));
  expect(out.steps).toEqual({ sheet: "Added 3 rows to the Blogs tab", task: "Task created" });
});

it("still queues topics when the sheet isn't linked", async () => {
  db.blogAutomationConfig.findUnique.mockResolvedValue({ seoSheetId: null });
  const out = await approveResearch("r1", ["k1"], "u1");
  expect(db.blogTopic.create).toHaveBeenCalledTimes(1);
  expect(appendBlogRows).not.toHaveBeenCalled();
  expect(out.steps.sheet).toMatch(/No SEO sheet linked/);
});

it("refuses a run that is no longer pending", async () => {
  db.blogKeywordResearch.updateMany.mockResolvedValue({ count: 0 });
  await expect(approveResearch("r1", ["k1"], "u1")).rejects.toThrow(/already/);
});
```

Append to `config.test.ts`:

```ts
it("accepts an SEO sheet URL and stores the id", () => {
  expect(buildBlogConfigPatch({ seoSheetId: "https://docs.google.com/spreadsheets/d/1AbC_d-9xyz1234567890123456/edit" })).toEqual({
    seoSheetId: "1AbC_d-9xyz1234567890123456",
  });
  expect(() => buildBlogConfigPatch({ seoSheetId: "nope" })).toThrow(/SEO sheet/);
  expect(buildBlogConfigPatch({ seoSheetId: "" })).toEqual({ seoSheetId: null });
});
```

- [ ] **Step 2: Run, verify FAIL.** Run: `npx jest src/lib/blog`

- [ ] **Step 3: `config.ts`**: add `seoSheetId?: string | null;` to `BlogConfigInput`, import `extractSheetId` from `@/lib/blog/sheet`, and in `buildBlogConfigPatch`:

```ts
  if (input.seoSheetId !== undefined) {
    const raw = input.seoSheetId?.trim() ?? "";
    const id = raw ? extractSheetId(raw) : null;
    if (raw && !id) throw new BlogConfigError("SEO sheet must be a Google Sheets link or id");
    patch.seoSheetId = id;
  }
```

- [ ] **Step 4: `src/lib/blog/run.ts`** (moved out of `createBlogPostNow` so research + write share it)

```ts
import prisma from "@/lib/prisma";
import { BLOG_AUTOMATION_KEY } from "@/lib/blog/constants";

/** Runs the Blog & Social skill for one client now (2-5 min). Caller sets/clears the manual flag. */
export async function runBlogSkillFor(clientAccountId: string, clientName: string) {
  const automation = await prisma.automation.findUnique({
    where: { key: BLOG_AUTOMATION_KEY },
    select: { id: true, skillId: true, input: true, skill: { select: { name: true } } },
  });
  if (!automation) return { ok: false, summary: "The Blog & Social automation isn't set up yet", startedAt: new Date() };
  // Dynamic import keeps the heavy executor chain out of this module's load path.
  const { runClientOnce } = await import("@/lib/automations/scheduler");
  const startedAt = new Date();
  const r = await runClientOnce({
    skillId: automation.skillId,
    skillName: automation.skill.name,
    baseInput: (automation.input ?? {}) as Record<string, unknown>,
    clientAccountId,
    clientName,
    automationId: automation.id,
  });
  return { ...r, startedAt };
}

export const sidecarMessage = (summary: string, fallback: string) =>
  /^fetch failed$|ECONNREFUSED/i.test(summary)
    ? `Couldn't reach the Claude Code sidecar at ${process.env.CLAUDE_SIDECAR_URL ?? "(CLAUDE_SIDECAR_URL unset)"}. Is it running?`
    : `${fallback} Agent said: ${summary.slice(0, 300)}`;
```

In `createBlogPostNow`: delete the `automation` lookup + the dynamic-import block, keep the client checks, set `data: { manualRequestedAt: new Date(), manualMode: "WRITE" }`, call `const r = await runBlogSkillFor(clientAccountId, client.businessName); const startedAt = r.startedAt;` (keep the `created` lookup), use `sidecarMessage(r.summary, "No draft was saved.")`, and clear `{ manualRequestedAt: null, manualMode: null }` in `finally`. Also add `seoSheetId: c.seoSheetId,` to `getBlogSettings`'s return.

- [ ] **Step 5: `src/lib/blog/research/approve.ts`**

```ts
// kw-weakness-finder Steps 8-9, after the team's APPROVE.
import prisma from "@/lib/prisma";
import { ensureBlogsTab, appendBlogRows, keywordSheetRow, sheetUrl } from "@/lib/blog/sheet";
import { createBoardTask } from "@/lib/blog/board";
import { notifyDiscord } from "@/lib/notifications/discord";
import { signalsLabel, type ResearchRow, type ResearchSummary } from "@/lib/blog/research/score";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Drive search results → the client's main SEO sheet first (skill Step 8: brand-named, in an "SEO" folder). */
export function rankSeoSheets(files: { id: string; name: string; parentName: string | null }[], brand: string) {
  const b = brand.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return files
    .filter((f) => !/on-?page|citation|report/i.test(f.name))
    .map((f) => {
      const n = f.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const score = (f.parentName?.trim().toLowerCase() === "seo" ? 4 : 0) + (n === b ? 3 : n.startsWith(b) ? 2 : 0) - n.length / 100;
      return { id: f.id, name: f.name, folder: f.parentName, score };
    })
    .sort((a, b2) => b2.score - a.score)
    .map(({ id, name, folder }) => ({ id, name, folder }));
}

export async function approveResearch(id: string, keywords: string[], userId: string) {
  const research = await prisma.blogKeywordResearch.findUnique({
    where: { id },
    select: { id: true, clientAccountId: true, status: true, rows: true, summary: true },
  });
  if (!research) throw new Error("Research not found");
  const claim = await prisma.blogKeywordResearch.updateMany({
    where: { id, status: "PENDING_APPROVAL" },
    data: { status: "APPROVED", decidedById: userId, decidedAt: new Date() },
  });
  if (claim.count !== 1) throw new Error("This keyword list was already approved or rejected");

  const pick = new Set(keywords.map((k) => k.toLowerCase()));
  const rows = (research.rows as ResearchRow[]).filter((r) => r.tier !== "SKIP" && pick.has(r.keyword));
  const tier1 = rows.filter((r) => r.tier === "TIER_1");

  const agg = await prisma.blogTopic.aggregate({
    where: { clientAccountId: research.clientAccountId, status: "QUEUED" },
    _max: { position: true },
  });
  let position = (agg._max.position ?? -1) + 1;
  const topicIds = new Map<string, string>();
  for (const r of tier1) {
    const t = await prisma.blogTopic.create({
      data: {
        clientAccountId: research.clientAccountId,
        source: "RESEARCH",
        topic: r.workingTitle,
        keyword: r.keyword,
        notes: `SERP ${r.score} (${signalsLabel(r.signals)})`,
        angle: r.angle,
        serpScore: r.score,
        currentRank: r.currentRank,
        paa: r.paa,
        aiOverview: r.aiOverview ?? undefined,
        researchId: research.id,
        position: position++,
        createdById: userId,
      },
      select: { id: true },
    });
    topicIds.set(r.keyword, t.id);
  }

  const [config, client] = await Promise.all([
    prisma.blogAutomationConfig.findUnique({ where: { clientAccountId: research.clientAccountId }, select: { seoSheetId: true } }),
    prisma.clientAccount.findUnique({
      where: { id: research.clientAccountId },
      select: { businessName: true, project: { select: { id: true } } },
    }),
  ]);

  const steps = { sheet: "", task: "" };
  if (!config?.seoSheetId) steps.sheet = "Skipped: No SEO sheet linked (Blog settings → SEO sheet)";
  else if (rows.length === 0) steps.sheet = "Nothing to add";
  else {
    try {
      await ensureBlogsTab(config.seoSheetId);
      const first = await appendBlogRows(
        config.seoSheetId,
        rows.map((r) => keywordSheetRow(r, r.serpTop.slice(0, 3).map((s) => s.domain).join(", ") || "Weak SERP"))
      );
      for (const [i, r] of rows.entries()) {
        const tid = topicIds.get(r.keyword);
        if (tid) await prisma.blogTopic.update({ where: { id: tid }, data: { sheetRow: first + i } });
      }
      steps.sheet = `Added ${rows.length} rows to the Blogs tab`;
    } catch (e) {
      steps.sheet = `Failed: ${msg(e)}`;
    }
  }

  const summary = research.summary as ResearchSummary;
  if (!client?.project) steps.task = "Skipped: no project linked to this client";
  else {
    try {
      await createBoardTask({
        projectId: client.project.id,
        title: `Keyword research: ${client.businessName} (${new Date().toISOString().slice(0, 10)})`,
        description: [
          `${summary.tier1} Tier 1, ${summary.tier2} Tier 2, ${summary.skip} skipped. Approved: ${rows.map((r) => r.keyword).join(", ") || "none"}.`,
          ...summary.patterns,
          config?.seoSheetId ? `Blogs tab: ${sheetUrl(config.seoSheetId)}` : "",
        ].filter(Boolean).join("\n"),
        column: "done",
      });
      steps.task = "Task created";
    } catch (e) {
      steps.task = `Failed: ${msg(e)}`;
    }
  }

  await prisma.blogKeywordResearch.update({ where: { id }, data: { steps } });
  await notifyDiscord("blog-syndication", {
    content: `Keywords approved for ${client?.businessName ?? "client"}: ${tier1.length} queued for writing. Sheet: ${steps.sheet}. Task: ${steps.task}.`,
  });
  return { topics: tier1.length, steps };
}
```

- [ ] **Step 6: `src/actions/blog-research.ts`**

```ts
"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getOrCreateBlogConfig } from "@/lib/blog/config";
import { runBlogSkillFor, sidecarMessage } from "@/lib/blog/run";
import { approveResearch } from "@/lib/blog/research/approve";

const CONTENT_PATH = "/tools/content";
const fail = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) });

export async function listKeywordResearch(clientAccountId?: string) {
  await requireAdminOrManager();
  return prisma.blogKeywordResearch.findMany({
    where: clientAccountId ? { clientAccountId } : {},
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true, clientAccountId: true, status: true, seedTopic: true, location: true, rows: true, summary: true,
      notes: true, rejectNote: true, steps: true, decidedAt: true, createdAt: true,
      clientAccount: { select: { businessName: true } },
    },
  });
}

/** Tools → Content "Research keywords": one research run for one client now (2-5 min). */
export async function runKeywordResearchNow(clientAccountId: string, seedTopic?: string) {
  await requireAdminOrManager();
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, aiContext: true, status: true, website: true },
  });
  if (!client) return { ok: false, message: "Client not found" };
  if (client.status !== "ACTIVE") return { ok: false, message: "This client is cancelled" };
  if (!client.aiContext?.trim()) return { ok: false, message: "This client has no AI Context to research from" };
  if (!client.website?.trim()) return { ok: false, message: "Add the client's website on the Clients page first" };
  const pending = await prisma.blogKeywordResearch.findFirst({
    where: { clientAccountId, status: "PENDING_APPROVAL" },
    select: { id: true },
  });
  if (pending) return { ok: false, message: "A keyword list is already waiting for approval for this client" };

  const config = await getOrCreateBlogConfig(clientAccountId);
  await prisma.blogAutomationConfig.update({
    where: { id: config.id },
    data: { manualRequestedAt: new Date(), manualMode: "RESEARCH", manualSeedTopic: seedTopic?.trim() || null },
  });
  try {
    const r = await runBlogSkillFor(clientAccountId, client.businessName);
    revalidatePath(CONTENT_PATH);
    const created = await prisma.blogKeywordResearch.findFirst({
      where: { clientAccountId, createdAt: { gte: r.startedAt } },
      select: { id: true },
    });
    if (created) return { ok: true, message: "Keyword list ready for approval", researchId: created.id };
    return { ok: false, message: sidecarMessage(r.summary, "No keyword list was saved.") };
  } finally {
    await prisma.blogAutomationConfig.update({
      where: { id: config.id },
      data: { manualRequestedAt: null, manualMode: null, manualSeedTopic: null },
    });
  }
}

export async function approveKeywordResearch(id: string, keywords: string[]) {
  const { userId } = await requireAdminOrManager();
  try {
    const r = await approveResearch(id, keywords, userId);
    revalidatePath(CONTENT_PATH);
    return { ok: true as const, message: `${r.topics} keyword(s) queued for writing. ${r.steps.sheet}. ${r.steps.task}.` };
  } catch (e) {
    return fail(e);
  }
}

export async function rejectKeywordResearch(id: string, note: string) {
  const { userId } = await requireAdminOrManager();
  const r = await prisma.blogKeywordResearch.updateMany({
    where: { id, status: "PENDING_APPROVAL" },
    data: { status: "REJECTED", rejectNote: note.trim() || null, decidedById: userId, decidedAt: new Date() },
  });
  if (r.count !== 1) return { ok: false as const, error: "This keyword list was already approved or rejected" };
  revalidatePath(CONTENT_PATH);
  return { ok: true as const };
}
```

- [ ] **Step 7: `findSeoSheet`** in `src/actions/blog.ts` (imports: `getDriveClient` from `@/lib/google-drive`, `rankSeoSheets` from `@/lib/blog/research/approve`)

```ts
/** Blog settings → SEO sheet → Find: the client's brand-named main SEO sheet (kw-weakness-finder Step 8). */
export async function findSeoSheet(clientAccountId: string) {
  await requireAdminOrManager();
  const drive = getDriveClient();
  if (!drive) return { ok: false as const, error: "Google Drive isn't configured" };
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { businessName: true } });
  if (!client) return { ok: false as const, error: "Client not found" };
  const brand = client.businessName.replace(/'/g, "\\'");
  try {
    const res = await drive.files.list({
      q: `name contains '${brand}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`,
      fields: "files(id,name,parents)",
      pageSize: 20,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
      corpora: "allDrives",
    });
    const files = res.data.files ?? [];
    const parentIds = [...new Set(files.flatMap((f) => f.parents ?? []))];
    const parentNames = new Map<string, string>();
    await Promise.all(
      parentIds.map(async (pid) => {
        const p = await drive.files.get({ fileId: pid, fields: "name", supportsAllDrives: true }).catch(() => null);
        if (p?.data.name) parentNames.set(pid, p.data.name);
      })
    );
    const candidates = rankSeoSheets(
      files.map((f) => ({ id: f.id!, name: f.name ?? "", parentName: parentNames.get(f.parents?.[0] ?? "") ?? null })),
      client.businessName
    ).slice(0, 5);
    return { ok: true as const, candidates };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
  }
}
```

- [ ] **Step 8: Run, verify PASS.** Run: `npx jest src/lib/blog`, `npx tsc --noEmit`, `npx eslint src/actions/blog.ts src/actions/blog-research.ts src/lib/blog`

- [ ] **Step 9: Stage** `git add src/lib/blog src/actions/blog.ts src/actions/blog-research.ts`

---

### Task 12: UI: Keywords tab + SEO sheet setting

**Files:**
- Modify: `src/app/(dashboard)/tools/content/page.tsx`
- Create: `src/components/tools/content/ContentTabs.tsx`
- Create: `src/components/tools/content/KeywordsView.tsx`
- Create: `src/components/tools/content/ResearchDialog.tsx`
- Modify: `src/components/automations/BlogSettingsSheet.tsx` (SEO sheet section; hide social channels while `SOCIAL_ENABLED` is false; auto-publish note)
- Modify: `src/components/tools/content/BlogPostPanel.tsx` (show the Social tab only when the post has social rows)

**Interfaces:**
- Consumes: actions from Task 11, `formatResearchTable` types (`ResearchRow`, `ResearchSummary`), `signalsLabel`.

- [ ] **Step 1: `page.tsx`**. Load research too, render tabs, and update the subtitle:

```tsx
import { listKeywordResearch } from "@/actions/blog-research";
import { ContentTabs } from "@/components/tools/content/ContentTabs";
// ...
export default async function ContentPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireAdminOrManager();
  const [{ tab }, posts, clients, research] = await Promise.all([searchParams, listBlogPosts(), listBlogClients(), listKeywordResearch()]);
```

Subtitle text: `Keyword research and blog posts for each client: research and approve keywords, then review, send and publish the posts written from them.` Replace `<BlogPostsView … />` with:

```tsx
      <ContentTabs
        initialTab={tab === "keywords" ? "keywords" : "posts"}
        posts={<BlogPostsView initialPosts={posts} clients={clients} />}
        keywords={<KeywordsView initialRuns={research} clients={clients} />}
        pendingKeywords={research.filter((r) => r.status === "PENDING_APPROVAL").length}
      />
```

(import `KeywordsView`; also fix the mojibake `Tools Â· Content` → `Tools · Content` in the eyebrow while editing this file).

- [ ] **Step 2: `ContentTabs.tsx`**

```tsx
"use client";

import { useState, type ReactNode } from "react";
import { Search, FileText } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

export function ContentTabs({
  initialTab,
  posts,
  keywords,
  pendingKeywords,
}: {
  initialTab: "posts" | "keywords";
  posts: ReactNode;
  keywords: ReactNode;
  pendingKeywords: number;
}) {
  const [tab, setTab] = useState(initialTab);
  return (
    <Tabs
      value={tab}
      onValueChange={(v) => {
        setTab(v as typeof tab);
        const url = new URL(window.location.href);
        url.searchParams.set("tab", v);
        window.history.replaceState(null, "", url);
      }}
      className="space-y-4"
    >
      <TabsList>
        <TabsTrigger value="keywords" className="gap-1.5">
          <Search className="h-3.5 w-3.5" /> Keywords
          {pendingKeywords > 0 && (
            <span className="rounded-full bg-amber-500/15 px-1.5 text-[10.5px] font-semibold tabular-nums text-amber-700 ring-1 ring-inset ring-amber-500/25 dark:text-amber-300">
              {pendingKeywords}
            </span>
          )}
        </TabsTrigger>
        <TabsTrigger value="posts" className="gap-1.5">
          <FileText className="h-3.5 w-3.5" /> Blog posts
        </TabsTrigger>
      </TabsList>
      <TabsContent value="keywords">{keywords}</TabsContent>
      <TabsContent value="posts">{posts}</TabsContent>
    </Tabs>
  );
}
```

- [ ] **Step 3: `ResearchDialog.tsx`**

```tsx
"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { runKeywordResearchNow } from "@/actions/blog-research";

type ClientOpt = { id: string; businessName: string };

export function ResearchDialog({
  open,
  onOpenChange,
  clients,
  defaultClientId,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  clients: ClientOpt[];
  defaultClientId?: string;
  onDone: () => void;
}) {
  const [clientId, setClientId] = useState(defaultClientId ?? "");
  const [seed, setSeed] = useState("");
  const [pending, start] = useTransition();

  function run() {
    start(async () => {
      const r = await runKeywordResearchNow(clientId, seed);
      if (!r.ok) return void toast.error(r.message);
      toast.success(r.message);
      onOpenChange(false);
      setSeed("");
      onDone();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !pending && onOpenChange(v)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Research keywords</DialogTitle>
          <DialogDescription>
            The agent proposes 10-15 long-tail keywords and MagnetOS scores how weak each Google top 10 is. You approve the
            list before anything is written. Takes 2-5 minutes.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Client</Label>
            <Select value={clientId} onValueChange={setClientId}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder="Pick a client" />
              </SelectTrigger>
              <SelectContent>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.businessName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="seed">
              Seed topic <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Input id="seed" placeholder="e.g. water heaters" value={seed} onChange={(e) => setSeed(e.target.value)} className="h-9" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={pending} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!clientId || pending} onClick={run} className="gap-1.5">
            {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {pending ? "Researching…" : "Research"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 4: `KeywordsView.tsx`** (one card per run, newest first; the pending card has checkboxes + Approve / Reject)

```tsx
"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Search, Check, X, Sparkles, Loader2, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { listKeywordResearch, approveKeywordResearch, rejectKeywordResearch } from "@/actions/blog-research";
import { signalsLabel, type ResearchRow, type ResearchSummary } from "@/lib/blog/research/score";
import { Chip } from "./shared";
import { ResearchDialog } from "./ResearchDialog";

type Run = Awaited<ReturnType<typeof listKeywordResearch>>[number];
type ClientOpt = { id: string; businessName: string };
const ALL = "__all";
const TIER: Record<ResearchRow["tier"], { label: string; tone: "emerald" | "sky" | "muted" }> = {
  TIER_1: { label: "Tier 1", tone: "emerald" },
  TIER_2: { label: "Tier 2", tone: "sky" },
  SKIP: { label: "Skip", tone: "muted" },
};
const STATUS: Record<Run["status"], { label: string; tone: "amber" | "emerald" | "rose" }> = {
  PENDING_APPROVAL: { label: "Awaiting approval", tone: "amber" },
  APPROVED: { label: "Approved", tone: "emerald" },
  REJECTED: { label: "Rejected", tone: "rose" },
};

export function KeywordsView({ initialRuns, clients }: { initialRuns: Run[]; clients: ClientOpt[] }) {
  const [runs, setRuns] = useState(initialRuns);
  const [client, setClient] = useState(ALL);
  const [researching, setResearching] = useState(false);
  const [loading, startLoading] = useTransition();
  const refetch = () => startLoading(async () => setRuns(await listKeywordResearch(client === ALL ? undefined : client)));
  const shown = client === ALL ? runs : runs.filter((r) => r.clientAccountId === client);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={client} onValueChange={(v) => { setClient(v); startLoading(async () => setRuns(await listKeywordResearch(v === ALL ? undefined : v))); }}>
          <SelectTrigger className="h-9 w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All clients</SelectItem>
            {clients.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.businessName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        <Button size="sm" className="ml-auto h-9 gap-1.5" onClick={() => setResearching(true)}>
          <Search className="h-3.5 w-3.5" /> Research keywords
        </Button>
      </div>

      {shown.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border/60 py-14 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/12 ring-1 ring-inset ring-primary/20">
            <Search className="h-4.5 w-4.5 text-primary" />
          </span>
          <p className="text-[14px] font-semibold">No keyword research yet</p>
          <p className="max-w-sm text-[12.5px] text-muted-foreground">
            Research keywords for a client. You approve the list, then the agent writes posts from it.
          </p>
        </div>
      ) : (
        shown.map((run) => <RunCard key={run.id} run={run} onChanged={refetch} />)
      )}

      <ResearchDialog
        open={researching}
        onOpenChange={setResearching}
        clients={clients}
        defaultClientId={client === ALL ? undefined : client}
        onDone={refetch}
      />
    </div>
  );
}

function RunCard({ run, onChanged }: { run: Run; onChanged: () => void }) {
  const rows = run.rows as ResearchRow[];
  const summary = run.summary as ResearchSummary;
  const steps = run.steps as { sheet?: string; task?: string } | null;
  const pendingRun = run.status === "PENDING_APPROVAL";
  const [picked, setPicked] = useState<Set<string>>(new Set(rows.filter((r) => r.tier !== "SKIP").map((r) => r.keyword)));
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, start] = useTransition();

  const toggle = (k: string, on: boolean) =>
    setPicked((s) => {
      const n = new Set(s);
      if (on) n.add(k);
      else n.delete(k);
      return n;
    });

  const approve = () =>
    start(async () => {
      const r = await approveKeywordResearch(run.id, [...picked]);
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message);
      onChanged();
    });
  const reject = () =>
    start(async () => {
      const r = await rejectKeywordResearch(run.id, note);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Rejected. The next run researches again with your note.");
      onChanged();
    });

  return (
    <section className="rounded-2xl border border-border/60 bg-card shadow-xs">
      <header className="flex flex-wrap items-center gap-2 border-b border-border/60 px-4 py-3">
        <p className="text-[14px] font-semibold">{run.clientAccount.businessName}</p>
        <Chip tone={STATUS[run.status].tone}>{STATUS[run.status].label}</Chip>
        <p className="text-[12px] text-muted-foreground">
          {new Date(run.createdAt).toLocaleDateString()} · {run.location}
          {run.seedTopic ? ` · seed: ${run.seedTopic}` : ""}
        </p>
        <p className="ml-auto text-[12px] tabular-nums text-muted-foreground">
          <span className="font-semibold text-emerald-700 dark:text-emerald-300">{summary.tier1} Tier 1</span> · {summary.tier2} Tier 2 ·{" "}
          {summary.skip} skip
        </p>
      </header>

      {(summary.top3.length > 0 || summary.patterns.length > 0) && (
        <div className="space-y-1 border-b border-border/60 px-4 py-3 text-[12.5px]">
          {summary.top3.length > 0 && (
            <p className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-primary" /> Publish first: <span className="font-medium">{summary.top3.join(", ")}</span>
            </p>
          )}
          {summary.patterns.map((p) => (
            <p key={p} className="text-muted-foreground">
              {p}
            </p>
          ))}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-[12.5px]">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              {pendingRun && <th className="w-10 px-4 py-2" />}
              <th className="px-4 py-2">Keyword</th>
              <th className="px-3 py-2 text-right">Score</th>
              <th className="px-3 py-2">Signals</th>
              <th className="px-3 py-2">Angle</th>
              <th className="px-3 py-2 text-right">Rank</th>
              <th className="px-3 py-2">AIO</th>
              <th className="px-3 py-2">Tier</th>
            </tr>
          </thead>
          <tbody>
            {[...rows].sort((a, b) => b.score - a.score).map((r) => (
              <tr key={r.keyword} className="border-t border-border/40 align-top">
                {pendingRun && (
                  <td className="px-4 py-2">
                    <Checkbox
                      disabled={r.tier === "SKIP"}
                      checked={picked.has(r.keyword)}
                      onCheckedChange={(v) => toggle(r.keyword, v === true)}
                      aria-label={`Approve ${r.keyword}`}
                    />
                  </td>
                )}
                <td className="px-4 py-2">
                  <p className="font-medium">{r.keyword}</p>
                  <p className="text-[11.5px] text-muted-foreground">{r.workingTitle}</p>
                  {r.skipped && <p className="text-[11.5px] text-rose-600 dark:text-rose-400">{r.skipped}</p>}
                </td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{r.score}</td>
                <td className="px-3 py-2 font-mono text-[11.5px] text-muted-foreground">{signalsLabel(r.signals)}</td>
                <td className="px-3 py-2">{r.angle ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{r.currentRank ?? "—"}</td>
                <td className="px-3 py-2 text-muted-foreground">{r.aiOverview?.detected ? "Yes" : "—"}</td>
                <td className="px-3 py-2">
                  <Chip tone={TIER[r.tier].tone}>{TIER[r.tier].label}</Chip>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {run.notes && <p className="border-t border-border/60 px-4 py-3 text-[12px] text-muted-foreground whitespace-pre-wrap">{run.notes}</p>}
      {run.status === "REJECTED" && run.rejectNote && (
        <p className="border-t border-border/60 px-4 py-3 text-[12px]">Rejected: {run.rejectNote}</p>
      )}
      {steps && (
        <p className="flex flex-wrap gap-x-4 border-t border-border/60 px-4 py-3 text-[12px] text-muted-foreground">
          <span>Sheet: {steps.sheet}</span>
          <span>Task: {steps.task}</span>
        </p>
      )}

      {pendingRun && (
        <footer className="space-y-3 border-t border-border/60 bg-card/60 px-4 py-3">
          {rejecting && (
            <Textarea rows={2} placeholder="What should the next research focus on?" value={note} onChange={(e) => setNote(e.target.value)} />
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p className="mr-auto text-[12px] text-muted-foreground">
              Tier 1 keywords go to the writing queue. Tier 1 and 2 go to the SEO sheet Blogs tab.
            </p>
            {rejecting ? (
              <>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => setRejecting(false)}>
                  Cancel
                </Button>
                <Button variant="destructive" size="sm" disabled={busy} onClick={reject} className="gap-1.5">
                  <X className="h-3.5 w-3.5" /> Reject list
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => setRejecting(true)}>
                  Reject
                </Button>
                <Button size="sm" disabled={busy || picked.size === 0} onClick={approve} className="gap-1.5">
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  Approve {picked.size}
                </Button>
              </>
            )}
          </div>
        </footer>
      )}
    </section>
  );
}
```

> Check `Chip`'s `tone` prop values in `src/components/tools/content/shared.tsx` and use the names it supports (map `muted` / `sky` to its closest tones if those don't exist). Remove the unused `ExternalLink` import if lint flags it.

- [ ] **Step 5: `BlogSettingsSheet.tsx`**
  - Import `findSeoSheet` from `@/actions/blog` and `SOCIAL_ENABLED` from `@/lib/blog/constants`.
  - Add state `const [sheet, setSheet] = useState('')` and `const [sheetCands, setSheetCands] = useState<{ id: string; name: string; folder: string | null }[]>([])`. In `apply`, `setSheet(r.seoSheetId ?? '')`.
  - In `save()` add `seoSheetId: sheet || null,`.
  - Wrap the "Social channels" `<section>` in `{SOCIAL_ENABLED && ( … )}`.
  - Change the Auto-publish help text to `Off: posts wait for approval in Tools → Content.` (unchanged in this stage; Part 1 replaces auto-publish with the client approval flow).
  - Add this section before "WordPress":

```tsx
            <section className="space-y-2 border-t border-border/60 pt-4">
              <Label htmlFor="seo-sheet">SEO sheet</Label>
              <p className="text-[12px] text-muted-foreground">
                The client&apos;s main SEO sheet (named after the brand, in their SEO folder). Approved keywords and published posts are
                logged on its Blogs tab.
              </p>
              <div className="flex gap-2">
                <Input
                  id="seo-sheet"
                  placeholder="Google Sheets link"
                  value={sheet}
                  onChange={(e) => setSheet(e.target.value)}
                  className="h-9"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-9"
                  disabled={busy}
                  onClick={() =>
                    startBusy(async () => {
                      const r = await findSeoSheet(clientAccountId)
                      if (!r.ok) return void toast.error(r.error)
                      if (r.candidates.length === 0) toast.error('No matching sheet found in Drive')
                      setSheetCands(r.candidates)
                    })
                  }
                >
                  Find
                </Button>
              </div>
              {sheetCands.length > 0 && (
                <div className="space-y-1 rounded-lg border border-border/60 p-1.5">
                  {sheetCands.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSheet(c.id)
                        setSheetCands([])
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-muted/60"
                    >
                      <span className="truncate">{c.name}</span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">{c.folder ?? ''}</span>
                    </button>
                  ))}
                </div>
              )}
              {sheet && (
                <a
                  href={`https://docs.google.com/spreadsheets/d/${sheet.match(/\/d\/([^/]+)/)?.[1] ?? sheet}/edit`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] text-primary underline"
                >
                  Open sheet
                </a>
              )}
            </section>
```

- [ ] **Step 6: `BlogPostPanel.tsx`**: render the Social tab button only when `post.socialPosts.length > 0`, and force `tab` to `"blog"` when there are none (e.g. `const hasSocial = post.socialPosts.length > 0;`, `const activeTab = hasSocial ? tab : "blog";`, and use `activeTab` wherever `tab` decides what renders).

- [ ] **Step 7: Lint + typecheck.** Run: `npx tsc --noEmit` and `npx eslint src/components/tools/content src/components/automations/BlogSettingsSheet.tsx "src/app/(dashboard)/tools/content"`. Expected: clean.

- [ ] **Step 8: Ask the user to verify in the browser** (they run `npm run dev`). Tools → Content → Keywords tab in **light and dark**: empty state, the Research dialog, and after a real run, the table plus Approve/Reject. Blog settings → SEO sheet → Find.

- [ ] **Step 9: Stage** `git add "src/app/(dashboard)/tools/content" src/components/tools/content src/components/automations/BlogSettingsSheet.tsx`

---

### Task 13: Agent instructions (research + write modes)

**Files:**
- Modify: `scripts/seed-blog-social-skill.ts`

- [ ] **Step 1: Replace `promptTemplate`.** Keep the existing HARD RULES block and the WRITE steps from the current file (steps 3–8: research the site, write, image, notes, self-check, submit). Then:
  - Delete the old step 2 (keyword choice) and the social step (6).
  - Change the opening of STEPS to:

```ts
    'STEPS:',
    '1. Call blog_run_context.',
    '   - blocked "NOT_DUE" → return exactly: NOT_DUE.',
    '   - blocked "AWAITING_KEYWORD_APPROVAL" → return exactly: AWAITING_KEYWORD_APPROVAL.',
    '   - blocked "NO_APPROVED_KEYWORD" → return exactly: NO_APPROVED_KEYWORD, research keywords first.',
    '   - any other blocked → return exactly: BLOCKED, <blocked text>.',
    '   - mode "RESEARCH" → do RESEARCH below. mode "WRITE" → do WRITE below.',
    '',
    'RESEARCH (kw-weakness-finder, keyword-research-local):',
    'R1. Context: services (niche), research.location, research.seedTopic (focus on it when set), research.gscQueries (queries the site already gets impressions for at positions 4-20: strong candidates), research.publishedKeywords and recentPosts (already covered: skip), sitePages (a service page owns its commercial keyword: skip it, the blog takes the informational angle), research.rejectNote (the team rejected the last list: follow it), and avoid topics in the client context.',
    'R2. Write 10-15 long-tail candidates. Prioritize question keywords ("how much does X cost in [city]", "how to fix X"), problem-aware keywords ("X not working", "X keeps Y"), comparison keywords ("best X in [city]", "X vs Y"), and hyper-local suburb + service combos. Cover several categories: cost, repair vs replace, emergency, seasonal, problem/symptom, FAQ. Avoid head terms (single service + city), anything already published, and avoid-topics.',
    'R3. For each, write a real working headline (like a blog title, not the bare keyword).',
    'R4. Call blog_research_submit ONCE with the candidates and notes (where each idea came from, what you excluded and why). If it returns an error, fix exactly what it lists and call it again (at most one retry).',
    'R5. Return ONLY its "headline". The team approves the list in MagnetOS; do not write a post in this run.',
    '',
    'WRITE (blog-pipeline Part 1):',
    'W1. The keyword is topic.keyword (approved by the team). Use topic.angle as the content angle (cost guide / how-to / comparison / local service / problem-solution), topic.paa as the FAQ questions where they fit, and when topic.aiOverview.detected is true aim the short answer squarely at that query. Pass topic.id as topicId.',
    'W2. Cannibalization check: if a sitePage or recentPost already targets this keyword, keep the angle distinct, link to that page, and explain in notes.',
```

  Renumber the remaining write steps W3…W8 (research the site → write → image → notes → self-check → blog_submit), and remove every mention of `social` / channels from them. Pass `social: {}` in blog_submit and note "Social posts are paused: send social as {}".

- [ ] **Step 2: Typecheck** `npx tsc --noEmit`.

- [ ] **Step 3: Ask the user before running the seed** (it updates the shared DB skill prompt, which production uses): "Run `npx tsx scripts/seed-blog-social-skill.ts` now?" Run it only on a yes.

- [ ] **Step 4: Stage** `git add scripts/seed-blog-social-skill.ts`

---

### Task 14: Docs + full verification

**Files:**
- Modify: `CLAUDE.md` (Blog & Social section + MCP tool list/count 44 → 45 + env note)
- Modify: `src/components/admin/api-docs-content.tsx:2063-2066`
- Modify: `MM-Task-Tracker.md` (Blog tools section, if present; otherwise skip)
- Modify: `docs/superpowers/goals/2026-09-27-bryce-roadmap.md` (goal 5 checklist line)

- [ ] **Step 1: API docs grid** (`api-docs-content.tsx`):

```tsx
              { category: "Blog & Social (automation)", tools: [
                ["blog_run_context", "R", "Run mode (RESEARCH / WRITE), client site, location, approved topic + research, site pages, recent posts, photos"],
                ["blog_research_submit", "W", "Submit 10-15 candidate keywords. MagnetOS scores SERP weakness (Tier 1/2/Skip + angle) for team approval"],
                ["blog_submit", "W", "Submit the blog post written from an approved keyword. MagnetOS validates, stores, publishes or queues"],
              ]},
```

- [ ] **Step 2: CLAUDE.md**:
  - In the MCP section change `44 tools` → `45 tools` and add `blog_research_submit` after `blog_run_context` in the list.
  - In "Blog & Social Automation" add a bullet:

  > **Keyword research (kw-weakness-finder, Stage 0):** the run has two modes decided by `blog_run_context`. With no approved keyword queued, the agent proposes 10–15 long-tail candidates through `blog_research_submit`. MagnetOS scores each against the live DataForSEO top 10 (forum +20 / social +15 / directory +10 / weak title +10 / small site +5, capped at 100 → Tier 1 ≥ 60, Tier 2 30–59, Skip), plus mcpscraper People Also Ask / AI Overview and GSC current rank (`src/lib/blog/research/`). It stores a `BlogKeywordResearch` for the team to **Approve** in Tools → Content → Keywords. Approve → Tier 1 → `BlogTopic` (source `RESEARCH`), Tier 1 + 2 → the client's SEO sheet **Blogs** tab via the Sheets API (`src/lib/blog/sheet.ts`; sheet id in Blog settings, Find searches Drive), and a Done task on the SEO board (`src/lib/blog/board.ts`). The writer only writes from approved topics; a manual Create post with an empty queue returns `NO_APPROVED_KEYWORD`. Research never consumes the cadence period. Social is paused (`SOCIAL_ENABLED = false`). Spec `docs/superpowers/specs/2026-10-01-blog-pipeline-alignment-design.md`; plan `docs/superpowers/plans/2026-10-01-blog-pipeline-stage0-keyword-research.md`. Migration `20261001010000_blog_keyword_research`.

- [ ] **Step 3: Roadmap** (goal 5 checklist): add `- [x] Stage 0 keyword research (kw-weakness-finder) built; Part 1 (Drive Doc + client approval) and Part 2 (publish + index) next`.

- [ ] **Step 4: Full checks**

Run:
```
npx jest src/lib/blog src/lib/serp src/lib/wordpress
npx tsc --noEmit
npx eslint src/lib/blog src/lib/google src/lib/serp src/actions/blog.ts src/actions/blog-research.ts src/components/tools/content src/components/automations/BlogSettingsSheet.tsx scripts/seed-blog-social-skill.ts scripts/check-google-scopes.ts
```
Expected: all tests pass; no type errors; no lint errors in touched files.

- [ ] **Step 5: Pilot (with the user)**
  1. Blog settings → link one client's SEO sheet (Find).
  2. Tools → Content → Keywords → Research keywords (local sidecar).
  3. Check the table, Discord post, and approve 2–3 keywords.
  4. Confirm the Blogs tab rows (created and formatted if missing), the queued topics, and the Done task.
  5. Blog posts → Create post → the draft uses the top approved keyword and its angle/PAA.

  Report results faithfully, including anything that failed.

- [ ] **Step 6: Stage docs** `git add CLAUDE.md src/components/admin/api-docs-content.tsx docs/superpowers` and ask the user whether to commit.

---

## Self-review notes

- Spec §4 coverage: Steps 1–9 map to Tasks 6 (context), 13 (candidates), 3–5 + 9 (scoring/output), 11–12 (approval), 8 + 11 (sheet), 7 + 11 (task). §5 SEO sheet + Find → Tasks 8, 11, 12. §8 Stage 0 schema → Task 2. §9 social pause → Tasks 6, 12, 13.
- Spec deviation: `locationCode` is stored as a DataForSEO `location_name` string (`BlogAutomationConfig.location`), because SERP calls accept the name directly and a lookup table isn't needed. US fallback is kept.
- Deferred to the Part 1 / Part 2 plans: `TEAM_REVIEW` / `CLIENT_REVIEW` / `CHANGES_REQUESTED` statuses, Drive Doc, review page, 7-day cron, publish/on-page/IndexNow, SEO bridge plugin, reciprocal links, auto-publish removal.
