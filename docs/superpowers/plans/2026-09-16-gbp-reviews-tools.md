# GBP Reviews Tools Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/tools/gbp` page to browse each location's Google reviews and post AI-drafted, human-approved replies via the official Business Profile API.

**Architecture:** OAuth (refresh token, `business.manage`) → a cached read/reply client over the Business Profile APIs → Haiku reply drafter → admin-gated server actions → a Tools page. Live fetch, no DB. Review-first: replies post only on an operator click.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript (strict), `@anthropic-ai/sdk` (Haiku `claude-haiku-4-5-20251001`), Jest.

## Global Constraints

- TypeScript strict; path alias `@/*` → `src/*`.
- Verify with `npx tsc --noEmit`, `npx jest src/lib/gbp`, `npx eslint <changed>`.
- Commit prefixes `feat(gbp):` / `test:`; end every commit message with:
  `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`
- **Never push**; local commits only; branch `feat/gbp-reviews`.
- New env (all optional; page shows "not configured" when unset):
  `GBP_OAUTH_CLIENT_ID`, `GBP_OAUTH_CLIENT_SECRET`, `GBP_OAUTH_REFRESH_TOKEN`.
- API bases: accounts `https://mybusinessaccountmanagement.googleapis.com/v1`,
  locations `https://mybusinessbusinessinformation.googleapis.com/v1`,
  reviews (v4) `https://mybusiness.googleapis.com/v4`.
- Admin/manager only (`requireAdminOrManager` from `@/lib/agents/auth`).

## File Structure

- `src/lib/gbp/oauth.ts` — `isGbpConfigured()`, `getGbpAccessToken()`.
- `src/lib/gbp/types.ts` — `GbpLocation`, `GbpReview`.
- `src/lib/gbp/parse.ts` — pure parsers (`parseLocation`, `parseReview`, `starToNumber`).
- `src/lib/gbp/api.ts` — `listLocations`, `listReviews`, `replyToReview`, `deleteReply`.
- `src/lib/gbp/reply-drafter.ts` — `buildReplyPrompt`, `draftReviewReply`.
- `src/actions/gbp.ts` — admin-gated server actions.
- `src/app/(dashboard)/tools/gbp/page.tsx` — server page.
- `src/components/tools/gbp/GbpReviewsView.tsx` — the UI.
- `src/components/shared/sidebar.tsx` — add "GBP" under Tools.

---

### Task 1: OAuth + config

**Files:**
- Create: `src/lib/gbp/oauth.ts`
- Test: `src/lib/gbp/__tests__/oauth.test.ts`

**Interfaces:**
- Produces: `isGbpConfigured(): boolean`, `getGbpAccessToken(): Promise<string>`, `class GbpOauthError`.

- [ ] **Step 1: Write failing tests**

```ts
import { isGbpConfigured, getGbpAccessToken } from "@/lib/gbp/oauth";

const OLD = process.env;
beforeEach(() => {
  jest.resetAllMocks();
  process.env = { ...OLD, GBP_OAUTH_CLIENT_ID: "id", GBP_OAUTH_CLIENT_SECRET: "sec", GBP_OAUTH_REFRESH_TOKEN: "ref" };
  global.fetch = jest.fn();
});
afterAll(() => { process.env = OLD; });

it("isGbpConfigured true only with all three env vars", () => {
  expect(isGbpConfigured()).toBe(true);
  delete process.env.GBP_OAUTH_REFRESH_TOKEN;
  expect(isGbpConfigured()).toBe(false);
});

it("mints an access token from the refresh token", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ access_token: "AT", expires_in: 3600 }) });
  const t = await getGbpAccessToken();
  expect(t).toBe("AT");
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toBe("https://oauth2.googleapis.com/token");
  expect(init.method).toBe("POST");
});

it("throws GbpOauthError on refresh failure", async () => {
  (globalThis as any).gbpToken = undefined;
  (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 400, text: async () => "bad" });
  await expect(getGbpAccessToken()).rejects.toThrow(/OAuth refresh failed/);
});
```

- [ ] **Step 2: Run — verify fail** (`npx jest src/lib/gbp/__tests__/oauth.test.ts`) → module not found.

- [ ] **Step 3: Implement** `src/lib/gbp/oauth.ts` (mirror `src/lib/lsa/oauth.ts`):

```ts
type CachedToken = { accessToken: string; expiresAt: number };
const g = globalThis as unknown as { gbpToken: CachedToken | undefined };
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

export class GbpOauthError extends Error {
  constructor(m: string) { super(m); this.name = "GbpOauthError"; }
}

export function isGbpConfigured(): boolean {
  return !!(process.env.GBP_OAUTH_CLIENT_ID && process.env.GBP_OAUTH_CLIENT_SECRET && process.env.GBP_OAUTH_REFRESH_TOKEN);
}

export async function getGbpAccessToken(): Promise<string> {
  const clientId = process.env.GBP_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GBP_OAUTH_CLIENT_SECRET;
  const refreshToken = process.env.GBP_OAUTH_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) throw new GbpOauthError("Missing GBP_OAUTH_* env vars.");
  const now = Date.now();
  const cached = g.gbpToken;
  if (cached && cached.expiresAt - REFRESH_BUFFER_MS > now) return cached.accessToken;
  const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" });
  const res = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  if (!res.ok) throw new GbpOauthError(`OAuth refresh failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token || !json.expires_in) throw new GbpOauthError("OAuth refresh returned an invalid response.");
  g.gbpToken = { accessToken: json.access_token, expiresAt: now + json.expires_in * 1000 };
  return json.access_token;
}
```

- [ ] **Step 4: Run — verify pass.**
- [ ] **Step 5: Commit** (`git add src/lib/gbp/oauth.ts src/lib/gbp/__tests__/oauth.test.ts`).

---

### Task 2: Types + pure parsers

**Files:**
- Create: `src/lib/gbp/types.ts`, `src/lib/gbp/parse.ts`
- Test: `src/lib/gbp/__tests__/parse.test.ts`

**Interfaces:**
- Produces:
  - `type GbpLocation = { name: string; title: string; address: string | null }` (`name` = `accounts/{a}/locations/{l}`).
  - `type GbpReply = { comment: string; updateTime: string }`
  - `type GbpReview = { reviewId: string; name: string; reviewer: string; starRating: number; comment: string; createTime: string; reply: GbpReply | null }`
  - `starToNumber(s: string): number`, `parseLocation(raw): GbpLocation`, `parseReview(raw, locationName): GbpReview`.

- [ ] **Step 1: Write failing tests**

```ts
import { starToNumber, parseReview, parseLocation } from "@/lib/gbp/parse";

it("maps GBP star enum to a number", () => {
  expect(starToNumber("FIVE")).toBe(5);
  expect(starToNumber("ONE")).toBe(1);
  expect(starToNumber("STAR_RATING_UNSPECIFIED")).toBe(0);
});

it("parses a review with a reply", () => {
  const r = parseReview({
    reviewId: "r1",
    reviewer: { displayName: "Jane D" },
    starRating: "FOUR",
    comment: "Great work",
    createTime: "2026-09-10T00:00:00Z",
    reviewReply: { comment: "Thanks!", updateTime: "2026-09-11T00:00:00Z" },
  }, "accounts/1/locations/2");
  expect(r).toMatchObject({ reviewId: "r1", reviewer: "Jane D", starRating: 4, comment: "Great work", reply: { comment: "Thanks!" } });
  expect(r.name).toBe("accounts/1/locations/2");
});

it("parses a review without a reply", () => {
  const r = parseReview({ reviewId: "r2", reviewer: {}, starRating: "ONE", createTime: "t" }, "accounts/1/locations/2");
  expect(r.reply).toBeNull();
  expect(r.reviewer).toBe("Anonymous");
  expect(r.comment).toBe("");
});

it("parses a location", () => {
  const l = parseLocation({ name: "accounts/1/locations/2", title: "Acme Roofing", storefrontAddress: { addressLines: ["1 Main St"], locality: "Austin" } });
  expect(l).toMatchObject({ name: "accounts/1/locations/2", title: "Acme Roofing" });
  expect(l.address).toContain("Austin");
});
```

- [ ] **Step 2: Run — verify fail.**
- [ ] **Step 3: Implement** `src/lib/gbp/types.ts` (the type exports above) and `src/lib/gbp/parse.ts`:

```ts
import type { GbpLocation, GbpReview } from "./types";

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
export function starToNumber(s: string): number { return STARS[s] ?? 0; }

export function parseLocation(raw: any): GbpLocation {
  const a = raw?.storefrontAddress;
  const address = a ? [...(a.addressLines ?? []), a.locality, a.administrativeArea].filter(Boolean).join(", ") : null;
  return { name: String(raw?.name ?? ""), title: String(raw?.title ?? "(untitled)"), address: address || null };
}

export function parseReview(raw: any, locationName: string): GbpReview {
  const reply = raw?.reviewReply ? { comment: String(raw.reviewReply.comment ?? ""), updateTime: String(raw.reviewReply.updateTime ?? "") } : null;
  return {
    reviewId: String(raw?.reviewId ?? ""),
    name: locationName,
    reviewer: String(raw?.reviewer?.displayName ?? "Anonymous"),
    starRating: starToNumber(String(raw?.starRating ?? "")),
    comment: String(raw?.comment ?? ""),
    createTime: String(raw?.createTime ?? ""),
    reply,
  };
}
```

- [ ] **Step 4: Run — verify pass.**
- [ ] **Step 5: Commit.**

---

### Task 3: API client (list locations/reviews, reply, delete)

**Files:**
- Create: `src/lib/gbp/api.ts`
- Test: `src/lib/gbp/__tests__/api.test.ts`

**Interfaces:**
- Consumes: `getGbpAccessToken` (Task 1), `parseLocation`/`parseReview` (Task 2).
- Produces:
  - `listLocations(): Promise<GbpLocation[]>` (accounts → locations, all agency locations)
  - `listReviews(locationName: string): Promise<GbpReview[]>` (v4, paginated, cap 5 pages)
  - `replyToReview(locationName: string, reviewId: string, comment: string): Promise<void>`
  - `deleteReply(locationName: string, reviewId: string): Promise<void>`

- [ ] **Step 1: Write failing tests** (fetch mocked). Cover: `listReviews` sends `Authorization: Bearer` + hits `/v4/{location}/reviews` and maps rows; `replyToReview` PUTs `/reply` with `{ comment }`; a non-2xx throws.

```ts
import { listReviews, replyToReview } from "@/lib/gbp/api";
jest.mock("@/lib/gbp/oauth", () => ({ getGbpAccessToken: jest.fn().mockResolvedValue("AT"), isGbpConfigured: () => true }));

beforeEach(() => { global.fetch = jest.fn(); });

it("lists reviews for a location with bearer auth", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ reviews: [{ reviewId: "r1", reviewer: { displayName: "J" }, starRating: "FIVE", comment: "ok", createTime: "t" }] }) });
  const rows = await listReviews("accounts/1/locations/2");
  expect(rows[0].reviewId).toBe("r1");
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toContain("/v4/accounts/1/locations/2/reviews");
  expect(init.headers.Authorization).toBe("Bearer AT");
});

it("posts a reply via PUT /reply", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({}) });
  await replyToReview("accounts/1/locations/2", "r1", "Thanks!");
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toContain("/v4/accounts/1/locations/2/reviews/r1/reply");
  expect(init.method).toBe("PUT");
  expect(JSON.parse(init.body)).toEqual({ comment: "Thanks!" });
});

it("throws on a non-2xx", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 403, text: async () => "denied" });
  await expect(replyToReview("accounts/1/locations/2", "r1", "x")).rejects.toThrow(/403/);
});
```

- [ ] **Step 2: Run — verify fail.**
- [ ] **Step 3: Implement** `src/lib/gbp/api.ts`:

```ts
import { getGbpAccessToken } from "./oauth";
import { parseLocation, parseReview } from "./parse";
import type { GbpLocation, GbpReview } from "./types";

const ACCT = "https://mybusinessaccountmanagement.googleapis.com/v1";
const INFO = "https://mybusinessbusinessinformation.googleapis.com/v1";
const V4 = "https://mybusiness.googleapis.com/v4";

async function authed(url: string, init: RequestInit = {}) {
  const token = await getGbpAccessToken();
  const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`GBP ${init.method ?? "GET"} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}

export async function listLocations(): Promise<GbpLocation[]> {
  const acc = await (await authed(`${ACCT}/accounts`)).json() as { accounts?: { name: string }[] };
  const out: GbpLocation[] = [];
  for (const a of acc.accounts ?? []) {
    const mask = "readMask=name,title,storefrontAddress";
    const loc = await (await authed(`${INFO}/${a.name}/locations?${mask}&pageSize=100`)).json() as { locations?: unknown[] };
    for (const l of loc.locations ?? []) out.push(parseLocation(l));
  }
  return out;
}

export async function listReviews(locationName: string): Promise<GbpReview[]> {
  const out: GbpReview[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < 5; i++) {
    const q = pageToken ? `?pageToken=${pageToken}` : "";
    const json = await (await authed(`${V4}/${locationName}/reviews${q}`)).json() as { reviews?: unknown[]; nextPageToken?: string };
    for (const r of json.reviews ?? []) out.push(parseReview(r, locationName));
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return out;
}

export async function replyToReview(locationName: string, reviewId: string, comment: string): Promise<void> {
  await authed(`${V4}/${locationName}/reviews/${reviewId}/reply`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ comment }),
  });
}

export async function deleteReply(locationName: string, reviewId: string): Promise<void> {
  await authed(`${V4}/${locationName}/reviews/${reviewId}/reply`, { method: "DELETE" });
}
```

- [ ] **Step 4: Run — verify pass.**
- [ ] **Step 5: Commit.**

---

### Task 4: AI reply drafter (Haiku)

**Files:**
- Create: `src/lib/gbp/reply-drafter.ts`
- Test: `src/lib/gbp/__tests__/reply-drafter.test.ts`

**Interfaces:**
- Produces: `buildReplyPrompt(review: GbpReview, businessInfo: string | null): string`, `draftReviewReply(review: GbpReview, businessInfo: string | null): Promise<string>` (Haiku; falls back to a neutral template on no-key/error).

- [ ] **Step 1: Write failing tests** (mock `@anthropic-ai/sdk`; and a no-key fallback):

```ts
import { buildReplyPrompt, draftReviewReply } from "@/lib/gbp/reply-drafter";
const review = { reviewId: "r", name: "n", reviewer: "Jane", starRating: 5, comment: "Loved it", createTime: "t", reply: null };

it("prompt includes the review + rating + business info", () => {
  const p = buildReplyPrompt(review as any, "We do roofing in Austin.");
  expect(p).toContain("Loved it");
  expect(p).toContain("Austin");
  expect(p).toContain("5");
});

it("falls back to a template when no API key", async () => {
  const OLD = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  const out = await draftReviewReply(review as any, null);
  expect(out.length).toBeGreaterThan(0);
  process.env.ANTHROPIC_API_KEY = OLD;
});
```

- [ ] **Step 2: Run — verify fail.**
- [ ] **Step 3: Implement** `src/lib/gbp/reply-drafter.ts` (mirror `src/lib/lsa/reply-drafter.ts`): build a prompt instructing a short, warm, on-brand reply (thank positive reviewers; acknowledge + de-escalate negatives, invite offline contact; never argue; ≤ 60 words); call Haiku `claude-haiku-4-5-20251001`; on missing key or any error return a rating-appropriate template (e.g. 4–5★: "Thank you, {reviewer}! We really appreciate it." / ≤3★: "Thank you for the feedback, {reviewer}. We'd like to make this right — please reach out.").

- [ ] **Step 4: Run — verify pass.**
- [ ] **Step 5: Commit.**

---

### Task 5: Server actions

**Files:**
- Create: `src/actions/gbp.ts`

**Interfaces:**
- Consumes: `isGbpConfigured`, `listLocations`, `listReviews`, `replyToReview`, `deleteReply`, `draftReviewReply`.
- Produces (all `requireAdminOrManager()`-gated, `"use server"`):
  - `getGbpConfigured(): Promise<boolean>`
  - `listGbpLocations(): Promise<GbpLocation[]>`
  - `listGbpReviews(locationName: string): Promise<GbpReview[]>`
  - `draftGbpReply(locationName: string, reviewId: string): Promise<{ text: string } | { error: string }>` (fetches the review, drafts; no write)
  - `postGbpReply(locationName: string, reviewId: string, text: string): Promise<{ ok: true } | { error: string }>`
  - `deleteGbpReply(locationName: string, reviewId: string): Promise<{ ok: true } | { error: string }>`

- [ ] **Step 1: Implement** `src/actions/gbp.ts` — thin wrappers with `requireAdminOrManager()` + try/catch returning friendly `{ error }`. `draftGbpReply` calls `listReviews`, finds the review by id, and `draftReviewReply(review, businessInfo=null)` (business info source is a v1.1 nicety; pass null now).

- [ ] **Step 2: Verify** `npx tsc --noEmit && npx jest src/lib/gbp` → PASS.
- [ ] **Step 3: Commit.**

---

### Task 6: Page + component + sidebar

**Files:**
- Create: `src/app/(dashboard)/tools/gbp/page.tsx`, `src/components/tools/gbp/GbpReviewsView.tsx`
- Modify: `src/components/shared/sidebar.tsx`

**Interfaces:**
- Consumes: the Task-5 actions.

- [ ] **Step 1: Server page** — `export const dynamic = "force-dynamic"`; `requireAdminOrManager()`; if `!(await getGbpConfigured())` render a "GBP not configured" notice; else render `<GbpReviewsView initialLocations={await listGbpLocations()} />`.

- [ ] **Step 2: Component** (`"use client"`, follow the LSA Tools visual patterns / `lsa-ui` primitives): location picker (search) on the left; on select, `useTransition` → `listGbpReviews(name)`; render reviews (star row, reviewer, date, comment, reply status). For a `reply === null` review: **Draft reply (AI)** button → `draftGbpReply` → fills an editable `<Textarea>` → **Post reply** → `postGbpReply` → refresh. For a replied review: show the reply + **Edit** / **Delete** (`postGbpReply` overwrites; `deleteGbpReply`). A "needs reply / low rating" filter toggle. Toasts on success/error.

- [ ] **Step 3: Sidebar** — add a "GBP" link (`/tools/gbp`) under the Tools group next to LSA (admin/manager visibility, matching the LSA entry).

- [ ] **Step 4: Verify** `npx tsc --noEmit && npx eslint <the three files>` → PASS.

- [ ] **Step 5: Commit.**

---

## Prerequisite (for live use, not for the build)

Generate a **`business.manage` OAuth refresh token** for the agency Google account and set `GBP_OAUTH_CLIENT_ID/SECRET/REFRESH_TOKEN` (may reuse the existing Google OAuth client if it carries the scope). Until set, the page shows "not configured" and everything else (build + tests) still passes. Then verify a live reply against one real profile.

## Self-Review

- **Spec coverage:** location picker + filter (Task 6) ✓; reviews list w/ status (Tasks 2,3,6) ✓; AI draft review-first (Tasks 4,5,6) ✓; post/edit/delete reply (Tasks 3,5,6) ✓; live fetch + cache/no-DB (Task 3, actions) ✓; official API + OAuth (Tasks 1,3) ✓; admin-gated (Task 5) ✓; not-configured state (Tasks 1,6) ✓. Deferred items (persistence, alerts, mapping, posts/Q&A/insights) correctly absent.
- **Placeholder scan:** none — real code/commands throughout.
- **Type consistency:** `GbpLocation`/`GbpReview`/`GbpReply` defined in Task 2, used identically in Tasks 3–6; `listReviews(locationName)` / `replyToReview(locationName, reviewId, comment)` signatures consistent across api → actions → UI; `name` = `accounts/{a}/locations/{l}` used as the location handle everywhere.
