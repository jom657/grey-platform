# WhatsApp Send via MCP + REST (v1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expose the existing composer send path as a Claude Code MCP tool + REST endpoint so external agents can post text messages to a client's linked WhatsApp group under a rate-limited, bearer-authed contract.

**Architecture:** Two thin wrappers (`server.tool` in `/api/mcp/route.ts` and `POST /api/ext/whatsapp/send-message`) over one shared internal function `sendViaAgentKey({ apiKey, clientId?, projectId?, body, mentions? })`. The internal function resolves the target `WhatsappGroup` by walking `Client → ClientProjectLink → Project → WhatsappGroup` (or `Project → WhatsappGroup` directly), passes the rate-limit gate, and reuses the composer's provider abstraction + DB write + SSE broadcast. A companion `listClientsWithWhatsapp()` powers the discovery tool.

**Tech Stack:** Next.js 16 App Router (Route Handlers), Prisma 7, `@modelcontextprotocol/sdk` (already installed), Zod, ioredis via existing `getRedisConnection()` helper, Jest (ts-jest, node env).

**Spec:** `docs/superpowers/specs/2026-06-16-whatsapp-mcp-send-design.md`

## Global Constraints

- **Text-only in v1.** No media parameters accepted anywhere.
- **Rate limits: 3 sends per rolling 60s AND 20 sends per rolling 3600s**, per (API key × resolved client ID). Both checked; either can reject.
- **Sender label format:** `${keyCreator.name ?? keyCreator.email.split('@')[0]} (via Claude Code)`. Never user-supplied.
- **`isOutbound: true`** on every row this feature creates.
- **Bearer auth** via existing `AgentAccessKey` table. Query fallback `?api_key=` accepted (same as `/api/mcp`).
- **Provider gate:** `WHATSAPP_PROVIDER === 'whapi'` required — fail otherwise with the same error text the composer's `sendWhatsappMessage` returns.
- **No schema changes.** All feature data flows through existing tables.
- **Convention (from CLAUDE.md):** commits use lowercase prefixes (`feat:`, `fix:`, `refactor:`, `chore:`) and end with the trailer `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`. Never commit without explicit user approval — every commit step below is a stop-and-stage checkpoint if the user has opted for a single-commit-at-end cadence.

---

## Task 1: Extend `validateApiKey` to return key details

Rate limiting needs the key's `id`, and attribution needs the key creator's `name` / `email`. The existing `validateApiKey(request): Promise<boolean>` throws that data away. Add a companion `validateApiKeyDetails(request)` that returns the full context. Keep the existing boolean helper for its existing callers.

**Files:**
- Modify: `src/lib/api-auth.ts`
- Create: `src/lib/__tests__/api-auth.test.ts`

**Interfaces:**
- Consumes: nothing (existing `prisma`, `NextResponse`).
- Produces:
  - `validateApiKeyDetails(request: Request): Promise<{ id: string; createdBy: { id: string; name: string | null; email: string } } | null>` — reads Authorization Bearer header (or `?api_key=` query fallback), looks up the row, updates `lastUsedAt`, returns key details or null.

- [ ] **Step 1: Write the failing test**

Create `src/lib/__tests__/api-auth.test.ts`:

```ts
/**
 * @jest-environment node
 */
import { validateApiKeyDetails } from "../api-auth";

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agentAccessKey: {
      findUnique: jest.fn(),
      update: jest.fn(async () => ({})),
    },
  },
}));

import prisma from "@/lib/prisma";
const findMock = prisma.agentAccessKey.findUnique as jest.Mock;

function req(headers: Record<string, string> = {}, url = "http://localhost/x"): Request {
  return new Request(url, { headers });
}

beforeEach(() => findMock.mockReset());

describe("validateApiKeyDetails", () => {
  it("returns key details on valid bearer header", async () => {
    findMock.mockResolvedValue({
      id: "k1",
      createdBy: { id: "u1", name: "Alice", email: "alice@test.com" },
    });
    const result = await validateApiKeyDetails(
      req({ authorization: "Bearer secret-key" })
    );
    expect(result).toEqual({
      id: "k1",
      createdBy: { id: "u1", name: "Alice", email: "alice@test.com" },
    });
  });

  it("returns null when Authorization header is missing", async () => {
    const result = await validateApiKeyDetails(req());
    expect(result).toBeNull();
    expect(findMock).not.toHaveBeenCalled();
  });

  it("returns null when Authorization is not Bearer", async () => {
    const result = await validateApiKeyDetails(
      req({ authorization: "Basic abc" })
    );
    expect(result).toBeNull();
    expect(findMock).not.toHaveBeenCalled();
  });

  it("accepts key via ?api_key= query fallback", async () => {
    findMock.mockResolvedValue({
      id: "k1",
      createdBy: { id: "u1", name: null, email: "alice@test.com" },
    });
    const result = await validateApiKeyDetails(
      req({}, "http://localhost/x?api_key=fallback-key")
    );
    expect(result?.id).toBe("k1");
    expect(findMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: "fallback-key" } })
    );
  });

  it("returns null when key is not found", async () => {
    findMock.mockResolvedValue(null);
    const result = await validateApiKeyDetails(
      req({ authorization: "Bearer wrong-key" })
    );
    expect(result).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/__tests__/api-auth.test.ts`

Expected: All 5 tests fail because `validateApiKeyDetails` doesn't exist yet.

- [ ] **Step 3: Implement `validateApiKeyDetails`**

Replace the contents of `src/lib/api-auth.ts` with:

```ts
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";

/**
 * Validate the external API key and return the row plus creator details.
 * Reads the Authorization: Bearer header, or falls back to ?api_key=<key>
 * on the URL (needed for MCP clients that can't set custom headers, like
 * Claude.ai's connector UI). Updates lastUsedAt as a fire-and-forget.
 * Returns null if the key is missing or unknown.
 */
export async function validateApiKeyDetails(
  request: Request
): Promise<{
  id: string;
  createdBy: { id: string; name: string | null; email: string };
} | null> {
  const authHeader = request.headers.get("authorization");
  let key: string | null = null;
  if (authHeader?.startsWith("Bearer ")) {
    key = authHeader.slice(7).trim() || null;
  } else {
    try {
      const url = new URL(request.url);
      const q = url.searchParams.get("api_key");
      if (q) key = q.trim() || null;
    } catch {
      /* invalid URL — leave key as null */
    }
  }
  if (!key) return null;

  const apiKey = await prisma.agentAccessKey.findUnique({
    where: { key },
    select: {
      id: true,
      createdBy: { select: { id: true, name: true, email: true } },
    },
  });
  if (!apiKey) return null;

  // Update lastUsedAt fire-and-forget so the auth path stays cheap.
  prisma.agentAccessKey
    .update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  return apiKey;
}

/**
 * Backwards-compatible boolean-only variant. Preserved for existing
 * callers that don't need the key details.
 */
export async function validateApiKey(request: Request): Promise<boolean> {
  return (await validateApiKeyDetails(request)) !== null;
}

/** Standard 401 response for invalid/missing API key */
export function unauthorizedResponse() {
  return NextResponse.json(
    { success: false, error: "Invalid or missing API key" },
    { status: 401 }
  );
}
```

- [ ] **Step 4: Run tests to verify green**

Run: `npx jest src/lib/__tests__/api-auth.test.ts`

Expected: All 5 pass.

- [ ] **Step 5: TypeScript check**

Run: `npx tsc --noEmit`

Expected: no errors. Existing callers of `validateApiKey` unaffected because the boolean signature is preserved.

- [ ] **Step 6: Commit (await user approval)**

```bash
git add src/lib/api-auth.ts src/lib/__tests__/api-auth.test.ts
git commit -m "$(cat <<'EOF'
feat(auth): add validateApiKeyDetails returning key + creator info

Existing validateApiKey returns a boolean, which loses the key row's
id and the creator's name/email — needed by the upcoming WhatsApp
agent-send feature for rate limiting (keyed on api key id) and
attribution (senderName = "<keyCreator.name> (via Claude Code)").

New helper returns the full row shape; the boolean helper stays for
its existing callers (unchanged behavior).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: Sliding-window rate limiter with Redis + in-mem fallback

Enforces 3 sends per rolling 60s AND 20 sends per rolling 3600s per (key × client). Redis when available, per-process `Map` fallback otherwise (matches the CRM webhook queue's degradation pattern).

**Files:**
- Create: `src/lib/whatsapp/agent-send-rate-limit.ts`
- Create: `src/lib/whatsapp/__tests__/agent-send-rate-limit.test.ts`

**Interfaces:**
- Consumes: `getRedisConnection` from `@/lib/agents/queue` (existing).
- Produces:
  - `type RateLimitResult = { ok: true } | { ok: false; retryAfterSec: number; window: "min" | "hour" }`
  - `checkAndRecordRateLimit(keyId: string, clientId: string, nowMs?: number): Promise<RateLimitResult>` — checks both windows; on OK records the timestamp; on limit returns the shorter retry-after.
  - `resetRateLimitForTests(): void` — clears the in-memory fallback (test-only).

- [ ] **Step 1: Write the failing tests**

Create `src/lib/whatsapp/__tests__/agent-send-rate-limit.test.ts`:

```ts
/**
 * @jest-environment node
 */
// Force the in-memory fallback path — the Redis import will throw on
// connect in the test env and the helper handles that by degrading.
jest.mock("@/lib/agents/queue", () => ({
  getRedisConnection: () => {
    throw new Error("redis unavailable in tests");
  },
}));

import {
  checkAndRecordRateLimit,
  resetRateLimitForTests,
} from "../agent-send-rate-limit";

const KEY = "k1";
const CLIENT_A = "clientA";
const CLIENT_B = "clientB";

beforeEach(() => resetRateLimitForTests());

describe("checkAndRecordRateLimit (in-memory fallback)", () => {
  it("allows a burst up to the minute cap", async () => {
    const now = 1_700_000_000_000;
    for (let i = 0; i < 3; i++) {
      const r = await checkAndRecordRateLimit(KEY, CLIENT_A, now + i * 1000);
      expect(r).toEqual({ ok: true });
    }
  });

  it("rejects the 4th call in the same minute with a minute retryAfter", async () => {
    const now = 1_700_000_000_000;
    await checkAndRecordRateLimit(KEY, CLIENT_A, now);
    await checkAndRecordRateLimit(KEY, CLIENT_A, now + 1000);
    await checkAndRecordRateLimit(KEY, CLIENT_A, now + 2000);
    const r = await checkAndRecordRateLimit(KEY, CLIENT_A, now + 3000);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.window).toBe("min");
      // First send was at t=0, so 60 - 3 = 57s until it leaves the window
      expect(r.retryAfterSec).toBe(57);
    }
  });

  it("isolates per client — CLIENT_B is fresh after CLIENT_A is capped", async () => {
    const now = 1_700_000_000_000;
    await checkAndRecordRateLimit(KEY, CLIENT_A, now);
    await checkAndRecordRateLimit(KEY, CLIENT_A, now + 1000);
    await checkAndRecordRateLimit(KEY, CLIENT_A, now + 2000);
    const capA = await checkAndRecordRateLimit(KEY, CLIENT_A, now + 3000);
    expect(capA.ok).toBe(false);

    const okB = await checkAndRecordRateLimit(KEY, CLIENT_B, now + 3000);
    expect(okB).toEqual({ ok: true });
  });

  it("isolates per key — a second key has its own bucket", async () => {
    const now = 1_700_000_000_000;
    await checkAndRecordRateLimit("k1", CLIENT_A, now);
    await checkAndRecordRateLimit("k1", CLIENT_A, now + 1000);
    await checkAndRecordRateLimit("k1", CLIENT_A, now + 2000);
    const capK1 = await checkAndRecordRateLimit("k1", CLIENT_A, now + 3000);
    expect(capK1.ok).toBe(false);

    const okK2 = await checkAndRecordRateLimit("k2", CLIENT_A, now + 3000);
    expect(okK2).toEqual({ ok: true });
  });

  it("recovers on the minute window edge", async () => {
    const now = 1_700_000_000_000;
    for (let i = 0; i < 3; i++) {
      await checkAndRecordRateLimit(KEY, CLIENT_A, now + i * 1000);
    }
    // 60s + 1ms after the first send: first send falls out
    const recovered = await checkAndRecordRateLimit(
      KEY,
      CLIENT_A,
      now + 60_001
    );
    expect(recovered).toEqual({ ok: true });
  });

  it("rejects the 21st call in an hour with an hour retryAfter", async () => {
    const start = 1_700_000_000_000;
    // Spread 20 calls across the first 10 minutes (well under the minute cap
    // at each moment because they're 30s apart).
    for (let i = 0; i < 20; i++) {
      const r = await checkAndRecordRateLimit(
        KEY,
        CLIENT_A,
        start + i * 30_000
      );
      expect(r).toEqual({ ok: true });
    }
    // The 21st call, 40 minutes in
    const now = start + 40 * 60_000;
    const r = await checkAndRecordRateLimit(KEY, CLIENT_A, now);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.window).toBe("hour");
      // First send was at t=0 (start), so 3600 - 2400 = 1200s until it drops
      expect(r.retryAfterSec).toBe(1200);
    }
  });
});
```

- [ ] **Step 2: Run to confirm fail**

Run: `npx jest src/lib/whatsapp/__tests__/agent-send-rate-limit.test.ts`

Expected: All fail — module missing.

- [ ] **Step 3: Implement the rate limiter**

Create `src/lib/whatsapp/agent-send-rate-limit.ts`:

```ts
/**
 * Sliding-window rate limiter for WhatsApp agent sends.
 *
 * Two windows are enforced per (apiKeyId × clientId):
 *   - 3 sends per rolling 60 seconds
 *   - 20 sends per rolling 3600 seconds
 *
 * Primary backend: Redis sorted-set per bucket, TTL'd at 3600s. Redis is
 * shared across replicas.
 * Fallback: per-process Map<string, number[]> of timestamps. Loses
 * correctness across replicas but that's fine — MagnetOS is single-
 * replica per CLAUDE.md. TODO(multi-replica): if we ever go multi-
 * replica, remove the fallback and require Redis.
 */

const MIN_WINDOW_MS = 60_000;
const HOUR_WINDOW_MS = 3_600_000;
const MIN_CAP = 3;
const HOUR_CAP = 20;

export type RateLimitResult =
  | { ok: true }
  | { ok: false; retryAfterSec: number; window: "min" | "hour" };

// In-memory fallback: bucket key -> array of send-timestamps (ms).
const memBuckets = new Map<string, number[]>();

/** Test-only: wipe the in-memory fallback between tests. */
export function resetRateLimitForTests(): void {
  memBuckets.clear();
}

function bucketKey(keyId: string, clientId: string): string {
  return `wa-send:${keyId}:${clientId}`;
}

/**
 * Prune entries older than 1 hour, then return the pruned list.
 * Same pruning logic is used for both Redis (via ZREMRANGEBYSCORE) and
 * in-mem paths.
 */
function pruneToHour(timestamps: number[], nowMs: number): number[] {
  const cutoff = nowMs - HOUR_WINDOW_MS;
  return timestamps.filter((t) => t > cutoff);
}

function evaluateWindows(
  history: number[],
  nowMs: number
): RateLimitResult {
  const minWindow = history.filter((t) => t > nowMs - MIN_WINDOW_MS);
  if (minWindow.length >= MIN_CAP) {
    const oldestInMin = minWindow[0];
    // Seconds until the oldest send leaves the 60s window
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldestInMin + MIN_WINDOW_MS - nowMs) / 1000)
    );
    return { ok: false, retryAfterSec, window: "min" };
  }
  if (history.length >= HOUR_CAP) {
    const oldestInHour = history[0];
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldestInHour + HOUR_WINDOW_MS - nowMs) / 1000)
    );
    return { ok: false, retryAfterSec, window: "hour" };
  }
  return { ok: true };
}

async function checkViaRedis(
  keyId: string,
  clientId: string,
  nowMs: number
): Promise<RateLimitResult> {
  const { getRedisConnection } = await import("@/lib/agents/queue");
  const redis = getRedisConnection();
  const key = bucketKey(keyId, clientId);

  // Remove entries older than 1 hour, then read the remaining sorted
  // timestamps (ms as score). Small pipeline for atomicity.
  await redis.zremrangebyscore(key, "-inf", `(${nowMs - HOUR_WINDOW_MS}`);
  const raw = await redis.zrange(key, 0, -1, "WITHSCORES");
  const history: number[] = [];
  // ioredis returns [member, score, member, score, ...]
  for (let i = 0; i < raw.length; i += 2) {
    const score = Number(raw[i + 1]);
    if (Number.isFinite(score)) history.push(score);
  }
  history.sort((a, b) => a - b);

  const verdict = evaluateWindows(history, nowMs);
  if (verdict.ok) {
    await redis.zadd(key, nowMs, `${nowMs}`);
    await redis.pexpire(key, HOUR_WINDOW_MS);
  }
  return verdict;
}

function checkViaMemory(
  keyId: string,
  clientId: string,
  nowMs: number
): RateLimitResult {
  const key = bucketKey(keyId, clientId);
  const current = memBuckets.get(key) ?? [];
  const pruned = pruneToHour(current, nowMs).sort((a, b) => a - b);
  const verdict = evaluateWindows(pruned, nowMs);
  if (verdict.ok) {
    pruned.push(nowMs);
    memBuckets.set(key, pruned);
  } else {
    // Still persist the pruned list so we don't re-prune on every call.
    memBuckets.set(key, pruned);
  }
  return verdict;
}

export async function checkAndRecordRateLimit(
  keyId: string,
  clientId: string,
  nowMs: number = Date.now()
): Promise<RateLimitResult> {
  try {
    return await checkViaRedis(keyId, clientId, nowMs);
  } catch (err) {
    // Redis unavailable or the connection helper threw — fall back to
    // per-process memory. Log once so operational issues are visible.
    if (!(err as Error).message.includes("ECONNREFUSED")) {
      // eslint-disable-next-line no-console
      console.warn(
        "[wa-rate-limit] Redis unavailable, using in-memory fallback:",
        (err as Error).message
      );
    }
    return checkViaMemory(keyId, clientId, nowMs);
  }
}
```

- [ ] **Step 4: Run tests to confirm green**

Run: `npx jest src/lib/whatsapp/__tests__/agent-send-rate-limit.test.ts`

Expected: All 6 tests pass.

- [ ] **Step 5: TypeScript check**

Run: `npx tsc --noEmit`

Expected: no errors.

- [ ] **Step 6: Commit (await user approval)**

```bash
git add src/lib/whatsapp/agent-send-rate-limit.ts src/lib/whatsapp/__tests__/agent-send-rate-limit.test.ts
git commit -m "$(cat <<'EOF'
feat(whatsapp): sliding-window rate limiter for agent sends

3 sends per rolling 60s and 20 sends per rolling 3600s per (apiKeyId
x clientId). Redis sorted-set primary, in-memory Map fallback when
Redis is down (same degradation pattern the CRM webhook queue uses;
single-Railway-replica caveat documented in the file).

Returns a typed { ok: false, retryAfterSec, window } on limit so the
caller can surface an accurate retry-after in the tool/HTTP response.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: `sendViaAgentKey` + `listClientsWithWhatsapp` core

The single source of truth for the feature. Both wrappers (MCP + REST) call these two functions. Contains all validation, target resolution, rate-limit gating, attribution, DB write, and SSE broadcast.

**Files:**
- Create: `src/lib/whatsapp/agent-send.ts`
- Create: `src/lib/whatsapp/__tests__/agent-send.test.ts`

**Interfaces:**
- Consumes:
  - `validateApiKeyDetails` (Task 1)
  - `checkAndRecordRateLimit` (Task 2)
  - `getProvider` from `@/lib/whatsapp/provider` (existing)
  - `broadcastMessage` from `@/lib/whatsapp/broadcaster` (existing)
- Produces:
  - `type AgentSendInput = { apiKey: { id: string; createdBy: { id: string; name: string | null; email: string } }; clientId?: string; projectId?: string; body: string; mentions?: string[] }`
  - `type AgentSendResult = { ok: true; messageId: string; groupName: string } | { ok: false; error: string; retryAfterSec?: number; code: "MISSING_TARGET" | "NOT_FOUND" | "NO_GROUP" | "AMBIGUOUS" | "RATE_LIMIT" | "WRONG_PROVIDER" | "BAD_BODY" | "SEND_FAILED" }`
  - `sendViaAgentKey(input: AgentSendInput): Promise<AgentSendResult>`
  - `type WaTarget = { clientId: string; clientName: string; projectId: string; projectName: string; groupName: string; groupJid: string; provider: "whapi" | "baileys" }`
  - `listClientsWithWhatsapp(): Promise<WaTarget[]>` — returns clients whose linked project has a `WhatsappGroup`, ordered by `clientName` ascending.

- [ ] **Step 1: Write the failing tests**

Create `src/lib/whatsapp/__tests__/agent-send.test.ts`:

```ts
/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    client: { findUnique: jest.fn(), findMany: jest.fn() },
    project: { findUnique: jest.fn() },
    whatsappGroup: { findUnique: jest.fn() },
    whatsappConnection: { findUnique: jest.fn() },
    whatsappMessage: { create: jest.fn() },
  },
}));

jest.mock("@/lib/whatsapp/provider", () => ({
  getProvider: jest.fn(),
}));

jest.mock("@/lib/whatsapp/broadcaster", () => ({
  broadcastMessage: jest.fn(() => {}),
}));

jest.mock("../agent-send-rate-limit", () => ({
  checkAndRecordRateLimit: jest.fn(async () => ({ ok: true })),
}));

import prisma from "@/lib/prisma";
import { getProvider } from "@/lib/whatsapp/provider";
import {
  checkAndRecordRateLimit,
} from "../agent-send-rate-limit";
import {
  sendViaAgentKey,
  listClientsWithWhatsapp,
} from "../agent-send";

const clientFind = prisma.client.findUnique as jest.Mock;
const clientFindMany = prisma.client.findMany as jest.Mock;
const projectFind = prisma.project.findUnique as jest.Mock;
const groupFind = prisma.whatsappGroup.findUnique as jest.Mock;
const connFind = prisma.whatsappConnection.findUnique as jest.Mock;
const msgCreate = prisma.whatsappMessage.create as jest.Mock;
const providerMock = getProvider as jest.Mock;
const rateLimitMock = checkAndRecordRateLimit as jest.Mock;

const ORIGINAL_ENV = { ...process.env };
const API_KEY = {
  id: "k1",
  createdBy: { id: "u1", name: "Jomari Tacbil", email: "jom@test.com" },
};

beforeEach(() => {
  [
    clientFind,
    clientFindMany,
    projectFind,
    groupFind,
    connFind,
    msgCreate,
    providerMock,
    rateLimitMock,
  ].forEach((m) => m.mockReset());
  process.env.WHATSAPP_PROVIDER = "whapi";
  rateLimitMock.mockResolvedValue({ ok: true });
  clientFind.mockResolvedValue({
    id: "cln1",
    name: "Acme Corp",
    projectLink: { projectId: "prj1" },
  });
  projectFind.mockResolvedValue({ id: "prj1", name: "Acme SEO" });
  groupFind.mockResolvedValue({
    id: "g1",
    waGroupId: "12345@g.us",
    name: "Acme Support",
    projectId: "prj1",
  });
  connFind.mockResolvedValue({ phoneNumber: "639170000000" });
  msgCreate.mockResolvedValue({
    id: "msg1",
    content: "hi",
    senderName: "Jomari Tacbil (via Claude Code)",
    timestamp: new Date("2026-06-16T12:00:00Z"),
    isTaskCreated: false,
    taskId: null,
    isOutbound: true,
    mediaType: null,
    mediaUrl: null,
    mediaMimeType: null,
    mediaFilename: null,
  });
  providerMock.mockResolvedValue({
    sendTextToGroup: jest.fn(async () => ({ messageId: "wa-msg-1" })),
  });
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

describe("sendViaAgentKey", () => {
  it("sends via clientId and attributes to key creator", async () => {
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "hi",
    });
    expect(result).toEqual({
      ok: true,
      messageId: "msg1",
      groupName: "Acme Support",
    });
    expect(msgCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          senderName: "Jomari Tacbil (via Claude Code)",
          isOutbound: true,
          waMessageId: "wa-msg-1",
        }),
      })
    );
  });

  it("sends via projectId directly (no ClientProjectLink lookup)", async () => {
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      projectId: "prj1",
      body: "hi",
    });
    expect(result.ok).toBe(true);
    expect(clientFind).not.toHaveBeenCalled();
  });

  it("accepts both IDs when they resolve to the same group", async () => {
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      projectId: "prj1",
      body: "hi",
    });
    expect(result.ok).toBe(true);
  });

  it("rejects when clientId and projectId resolve to different groups", async () => {
    clientFind.mockResolvedValue({
      id: "cln1",
      name: "Acme",
      projectLink: { projectId: "prj-A" },
    });
    // Called twice — once for the client's project, once for the passed
    // projectId. Both look up whatsappGroup by projectId.
    groupFind
      .mockResolvedValueOnce({
        id: "gA",
        waGroupId: "A@g.us",
        name: "A Group",
        projectId: "prj-A",
      })
      .mockResolvedValueOnce({
        id: "gB",
        waGroupId: "B@g.us",
        name: "B Group",
        projectId: "prj-B",
      });
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      projectId: "prj-B",
      body: "hi",
    });
    expect(result).toEqual({
      ok: false,
      error: "clientId and projectId resolve to different groups",
      code: "AMBIGUOUS",
    });
  });

  it("rejects when neither clientId nor projectId provided", async () => {
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      body: "hi",
    });
    expect(result).toEqual({
      ok: false,
      error: "Provide either clientId or projectId",
      code: "MISSING_TARGET",
    });
  });

  it("rejects when project has no linked WhatsApp group", async () => {
    groupFind.mockResolvedValue(null);
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "hi",
    });
    expect(result).toEqual({
      ok: false,
      error: "Project has no WhatsApp group linked",
      code: "NO_GROUP",
    });
  });

  it("rejects empty and too-long bodies", async () => {
    const empty = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "   ",
    });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe("BAD_BODY");

    const tooLong = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "x".repeat(4001),
    });
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.code).toBe("BAD_BODY");
  });

  it("rejects when WHATSAPP_PROVIDER != whapi", async () => {
    process.env.WHATSAPP_PROVIDER = "baileys";
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "hi",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("WRONG_PROVIDER");
  });

  it("rejects when rate-limited and passes retryAfterSec through", async () => {
    rateLimitMock.mockResolvedValue({
      ok: false,
      retryAfterSec: 42,
      window: "min",
    });
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "hi",
    });
    expect(result).toEqual({
      ok: false,
      error: "Rate limit: 3/min exceeded. Retry after 42s.",
      code: "RATE_LIMIT",
      retryAfterSec: 42,
    });
  });

  it("falls back to email prefix when creator's name is null", async () => {
    const result = await sendViaAgentKey({
      apiKey: {
        id: "k1",
        createdBy: { id: "u1", name: null, email: "alice@test.com" },
      },
      clientId: "cln1",
      body: "hi",
    });
    expect(result.ok).toBe(true);
    expect(msgCreate.mock.calls[0][0].data.senderName).toBe(
      "alice (via Claude Code)"
    );
  });

  it("passes provider errors through as SEND_FAILED", async () => {
    providerMock.mockResolvedValue({
      sendTextToGroup: jest.fn(async () => {
        throw new Error("Whapi 429");
      }),
    });
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "hi",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("SEND_FAILED");
      expect(result.error).toMatch(/Whapi 429/);
    }
  });
});

describe("listClientsWithWhatsapp", () => {
  it("returns clients with linked WA groups, ordered by name", async () => {
    clientFindMany.mockResolvedValue([
      {
        id: "cln-A",
        name: "Acme",
        projectLink: {
          project: {
            id: "prj-A",
            name: "Acme SEO",
            whatsappGroup: { name: "Acme Support", waGroupId: "A@g.us" },
          },
        },
      },
      {
        id: "cln-B",
        name: "Beta",
        projectLink: {
          project: {
            id: "prj-B",
            name: "Beta Ads",
            whatsappGroup: null,  // filtered out
          },
        },
      },
      {
        id: "cln-C",
        name: "Cypress",
        projectLink: null,  // filtered out
      },
    ]);
    process.env.WHATSAPP_PROVIDER = "whapi";
    const result = await listClientsWithWhatsapp();
    expect(result).toEqual([
      {
        clientId: "cln-A",
        clientName: "Acme",
        projectId: "prj-A",
        projectName: "Acme SEO",
        groupName: "Acme Support",
        groupJid: "A@g.us",
        provider: "whapi",
      },
    ]);
  });

  it("returns empty array when no clients have WA", async () => {
    clientFindMany.mockResolvedValue([]);
    const result = await listClientsWithWhatsapp();
    expect(result).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to confirm fail**

Run: `npx jest src/lib/whatsapp/__tests__/agent-send.test.ts`

Expected: All fail — module missing.

- [ ] **Step 3: Implement `agent-send.ts`**

Create `src/lib/whatsapp/agent-send.ts`:

```ts
import prisma from "@/lib/prisma";
import { checkAndRecordRateLimit } from "./agent-send-rate-limit";

const MAX_BODY = 4000;
const CLAUDE_CODE_SUFFIX = " (via Claude Code)";

export type AgentSendCode =
  | "MISSING_TARGET"
  | "NOT_FOUND"
  | "NO_GROUP"
  | "AMBIGUOUS"
  | "RATE_LIMIT"
  | "WRONG_PROVIDER"
  | "BAD_BODY"
  | "SEND_FAILED";

export type AgentSendInput = {
  apiKey: {
    id: string;
    createdBy: { id: string; name: string | null; email: string };
  };
  clientId?: string;
  projectId?: string;
  body: string;
  mentions?: string[];
};

export type AgentSendResult =
  | { ok: true; messageId: string; groupName: string }
  | {
      ok: false;
      error: string;
      code: AgentSendCode;
      retryAfterSec?: number;
    };

function attributionName(createdBy: {
  name: string | null;
  email: string;
}): string {
  const bare =
    createdBy.name?.trim() || createdBy.email.split("@")[0] || "Team";
  return `${bare}${CLAUDE_CODE_SUFFIX}`;
}

/**
 * Send a WhatsApp message on behalf of an API key holder. Single source
 * of truth called from both the MCP tool and the REST endpoint.
 */
export async function sendViaAgentKey(
  input: AgentSendInput
): Promise<AgentSendResult> {
  const { apiKey, clientId, projectId, body, mentions } = input;

  // ── Provider gate ────────────────────────────────────────────────────
  const provider = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();
  if (provider !== "whapi") {
    return {
      ok: false,
      error: "Outbound is only available when WHATSAPP_PROVIDER=whapi",
      code: "WRONG_PROVIDER",
    };
  }

  // ── Body validation ──────────────────────────────────────────────────
  const text = body.trim();
  if (text.length === 0) {
    return { ok: false, error: "Message body is empty", code: "BAD_BODY" };
  }
  if (text.length > MAX_BODY) {
    return {
      ok: false,
      error: `Message body is too long (max ${MAX_BODY} chars)`,
      code: "BAD_BODY",
    };
  }

  // ── Target resolution ────────────────────────────────────────────────
  if (!clientId && !projectId) {
    return {
      ok: false,
      error: "Provide either clientId or projectId",
      code: "MISSING_TARGET",
    };
  }

  // Resolve project id from client if given
  let projectIdFromClient: string | undefined;
  if (clientId) {
    const client = await prisma.client.findUnique({
      where: { id: clientId },
      select: {
        id: true,
        name: true,
        projectLink: { select: { projectId: true } },
      },
    });
    if (!client) {
      return { ok: false, error: "Client not found", code: "NOT_FOUND" };
    }
    if (!client.projectLink) {
      return {
        ok: false,
        error: "Client has no linked project",
        code: "NO_GROUP",
      };
    }
    projectIdFromClient = client.projectLink.projectId;
  }

  // Ambiguity guard when both provided
  if (clientId && projectId) {
    const groupFromClient = await prisma.whatsappGroup.findUnique({
      where: { projectId: projectIdFromClient! },
    });
    const groupFromProject = await prisma.whatsappGroup.findUnique({
      where: { projectId },
    });
    if (!groupFromClient) {
      return {
        ok: false,
        error: "Project has no WhatsApp group linked",
        code: "NO_GROUP",
      };
    }
    if (!groupFromProject) {
      return {
        ok: false,
        error: "Project has no WhatsApp group linked",
        code: "NO_GROUP",
      };
    }
    if (groupFromClient.id !== groupFromProject.id) {
      return {
        ok: false,
        error: "clientId and projectId resolve to different groups",
        code: "AMBIGUOUS",
      };
    }
    // Same group — fall through with the resolved project.
  }

  const resolvedProjectId = (clientId ? projectIdFromClient : projectId)!;
  const group = await prisma.whatsappGroup.findUnique({
    where: { projectId: resolvedProjectId },
  });
  if (!group) {
    return {
      ok: false,
      error: "Project has no WhatsApp group linked",
      code: "NO_GROUP",
    };
  }

  // ── Rate limit ───────────────────────────────────────────────────────
  const rl = await checkAndRecordRateLimit(apiKey.id, group.id);
  if (!rl.ok) {
    return {
      ok: false,
      error: `Rate limit: ${
        rl.window === "min" ? "3/min" : "20/hour"
      } exceeded. Retry after ${rl.retryAfterSec}s.`,
      code: "RATE_LIMIT",
      retryAfterSec: rl.retryAfterSec,
    };
  }

  // ── Attribution + send ───────────────────────────────────────────────
  const senderName = attributionName(apiKey.createdBy);
  const conn = await prisma.whatsappConnection.findUnique({
    where: { id: "default" },
  });
  const senderPhone = conn?.phoneNumber ?? "";

  // Auto-extract @-mentions from the body when not explicitly provided.
  const extracted = (text.match(/@\+?\d{7,15}/g) ?? []).map((m) =>
    m.replace(/^@\+?/, "")
  );
  const allMentions = Array.from(
    new Set([...(mentions ?? []), ...extracted])
  );

  try {
    const { getProvider } = await import("@/lib/whatsapp/provider");
    const { broadcastMessage } = await import("@/lib/whatsapp/broadcaster");
    const prov = await getProvider();
    const { messageId } = await prov.sendTextToGroup({
      groupJid: group.waGroupId,
      body: text,
      mentions: allMentions.length > 0 ? allMentions : undefined,
    });

    const row = await prisma.whatsappMessage.create({
      data: {
        waMessageId: messageId,
        groupId: group.id,
        senderName,
        senderPhone,
        content: text,
        timestamp: new Date(),
        isTaskCreated: false,
        isOutbound: true,
      },
    });

    broadcastMessage(group.projectId, {
      id: row.id,
      senderName: row.senderName,
      content: row.content,
      timestamp: row.timestamp.toISOString(),
      isTaskCreated: false,
      isOutbound: true,
      taskId: null,
    });

    return { ok: true, messageId: row.id, groupName: group.name };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Send failed",
      code: "SEND_FAILED",
    };
  }
}

export type WaTarget = {
  clientId: string;
  clientName: string;
  projectId: string;
  projectName: string;
  groupName: string;
  groupJid: string;
  provider: "whapi" | "baileys";
};

/**
 * List clients whose linked project has a WhatsappGroup configured.
 * Ordered alphabetically by client name.
 */
export async function listClientsWithWhatsapp(): Promise<WaTarget[]> {
  const clients = await prisma.client.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      projectLink: {
        select: {
          project: {
            select: {
              id: true,
              name: true,
              whatsappGroup: { select: { name: true, waGroupId: true } },
            },
          },
        },
      },
    },
  });
  const provider = (
    (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase() as
      | "whapi"
      | "baileys"
  );
  const rows: WaTarget[] = [];
  for (const c of clients) {
    const project = c.projectLink?.project;
    const group = project?.whatsappGroup;
    if (!project || !group) continue;
    rows.push({
      clientId: c.id,
      clientName: c.name,
      projectId: project.id,
      projectName: project.name,
      groupName: group.name,
      groupJid: group.waGroupId,
      provider,
    });
  }
  return rows;
}
```

- [ ] **Step 4: Run tests to confirm green**

Run: `npx jest src/lib/whatsapp/__tests__/agent-send.test.ts`

Expected: All 12 tests pass.

- [ ] **Step 5: TypeScript check**

Run: `npx tsc --noEmit`

Expected: no errors.

- [ ] **Step 6: Commit (await user approval)**

```bash
git add src/lib/whatsapp/agent-send.ts src/lib/whatsapp/__tests__/agent-send.test.ts
git commit -m "$(cat <<'EOF'
feat(whatsapp): sendViaAgentKey + listClientsWithWhatsapp core

Single source of truth for the WhatsApp agent-send feature. Both the
MCP tool and the REST endpoint will delegate to sendViaAgentKey so
attribution, rate limiting, target resolution, and provider dispatch
can't drift between surfaces.

- Accepts clientId OR projectId (both supported; ambiguity guarded
  when they resolve to different groups).
- Attributes as "<keyCreator.name or email-prefix> (via Claude Code)"
  — never user-supplied.
- Gated on WHATSAPP_PROVIDER=whapi.
- Rate limits per (apiKey x resolvedGroup) via the sliding-window
  helper.
- Returns typed AgentSendResult with a code enum so callers can map
  to the right HTTP status without string-matching error text.

listClientsWithWhatsapp powers the discovery tool — returns only
clients whose linked project has a WhatsappGroup row.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: REST endpoint `POST /api/ext/whatsapp/send-message`

Thin wrapper over `sendViaAgentKey`. Bearer auth, JSON body, JSON response with error → HTTP status mapping.

**Files:**
- Create: `src/app/api/ext/whatsapp/send-message/route.ts`
- Create: `src/app/api/ext/whatsapp/send-message/__tests__/route.test.ts`

**Interfaces:**
- Consumes: `validateApiKeyDetails` (Task 1), `sendViaAgentKey` (Task 3).
- Produces: `POST` handler exported from the route file. Not called from other TypeScript.

- [ ] **Step 1: Write the failing tests**

Create `src/app/api/ext/whatsapp/send-message/__tests__/route.test.ts`:

```ts
/**
 * @jest-environment node
 */
jest.mock("@/lib/api-auth", () => ({
  validateApiKeyDetails: jest.fn(),
}));

jest.mock("@/lib/whatsapp/agent-send", () => ({
  sendViaAgentKey: jest.fn(),
}));

import { POST } from "../route";
import { validateApiKeyDetails } from "@/lib/api-auth";
import { sendViaAgentKey } from "@/lib/whatsapp/agent-send";

const authMock = validateApiKeyDetails as jest.Mock;
const sendMock = sendViaAgentKey as jest.Mock;

const API_KEY = {
  id: "k1",
  createdBy: { id: "u1", name: "Alice", email: "alice@x.com" },
};

function req(body: object, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/ext/whatsapp/send-message", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  authMock.mockReset();
  sendMock.mockReset();
});

describe("POST /api/ext/whatsapp/send-message", () => {
  it("returns 401 without valid bearer", async () => {
    authMock.mockResolvedValue(null);
    const res = await POST(req({ clientId: "cln1", body: "hi" }));
    expect(res.status).toBe(401);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("returns 400 with invalid JSON body", async () => {
    authMock.mockResolvedValue(API_KEY);
    const bad = new Request(
      "http://localhost/api/ext/whatsapp/send-message",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "not json",
      }
    );
    const res = await POST(bad);
    expect(res.status).toBe(400);
  });

  it("returns 200 with ok payload on happy path", async () => {
    authMock.mockResolvedValue(API_KEY);
    sendMock.mockResolvedValue({
      ok: true,
      messageId: "m1",
      groupName: "Acme",
    });
    const res = await POST(req({ clientId: "cln1", body: "hi" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ ok: true, messageId: "m1", groupName: "Acme" });
  });

  it("maps RATE_LIMIT → 429 and preserves retryAfterSec", async () => {
    authMock.mockResolvedValue(API_KEY);
    sendMock.mockResolvedValue({
      ok: false,
      error: "Rate limit: 3/min exceeded. Retry after 42s.",
      code: "RATE_LIMIT",
      retryAfterSec: 42,
    });
    const res = await POST(req({ clientId: "cln1", body: "hi" }));
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.retryAfterSec).toBe(42);
  });

  it("maps NOT_FOUND / NO_GROUP / AMBIGUOUS / MISSING_TARGET / BAD_BODY / WRONG_PROVIDER → 400", async () => {
    authMock.mockResolvedValue(API_KEY);
    for (const code of [
      "NOT_FOUND",
      "NO_GROUP",
      "AMBIGUOUS",
      "MISSING_TARGET",
      "BAD_BODY",
      "WRONG_PROVIDER",
    ]) {
      sendMock.mockResolvedValue({ ok: false, error: "x", code });
      const res = await POST(req({ clientId: "cln1", body: "hi" }));
      expect(res.status).toBe(400);
    }
  });

  it("maps SEND_FAILED → 502", async () => {
    authMock.mockResolvedValue(API_KEY);
    sendMock.mockResolvedValue({
      ok: false,
      error: "Whapi 500",
      code: "SEND_FAILED",
    });
    const res = await POST(req({ clientId: "cln1", body: "hi" }));
    expect(res.status).toBe(502);
  });
});
```

- [ ] **Step 2: Run to confirm fail**

Run: `npx jest src/app/api/ext/whatsapp/send-message/__tests__/route.test.ts`

Expected: All fail — route missing.

- [ ] **Step 3: Implement the route**

Create `src/app/api/ext/whatsapp/send-message/route.ts`:

```ts
import { NextResponse } from "next/server";
import { validateApiKeyDetails, unauthorizedResponse } from "@/lib/api-auth";
import {
  sendViaAgentKey,
  type AgentSendCode,
} from "@/lib/whatsapp/agent-send";

const CODE_TO_STATUS: Record<AgentSendCode, number> = {
  MISSING_TARGET: 400,
  NOT_FOUND: 400,
  NO_GROUP: 400,
  AMBIGUOUS: 400,
  BAD_BODY: 400,
  WRONG_PROVIDER: 400,
  RATE_LIMIT: 429,
  SEND_FAILED: 502,
};

export async function POST(req: Request): Promise<Response> {
  const apiKey = await validateApiKeyDetails(req);
  if (!apiKey) return unauthorizedResponse();

  let body: {
    clientId?: unknown;
    projectId?: unknown;
    body?: unknown;
    mentions?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const clientId =
    typeof body.clientId === "string" ? body.clientId : undefined;
  const projectId =
    typeof body.projectId === "string" ? body.projectId : undefined;
  const text = typeof body.body === "string" ? body.body : "";
  const mentions =
    Array.isArray(body.mentions) && body.mentions.every((m) => typeof m === "string")
      ? (body.mentions as string[])
      : undefined;

  const result = await sendViaAgentKey({
    apiKey,
    clientId,
    projectId,
    body: text,
    mentions,
  });

  if (result.ok) return NextResponse.json(result);
  const status = CODE_TO_STATUS[result.code] ?? 500;
  return NextResponse.json(result, { status });
}
```

- [ ] **Step 4: Run tests to confirm green**

Run: `npx jest src/app/api/ext/whatsapp/send-message/__tests__/route.test.ts`

Expected: All 6 tests pass.

- [ ] **Step 5: TypeScript check**

Run: `npx tsc --noEmit`

Expected: no errors.

- [ ] **Step 6: Commit (await user approval)**

```bash
git add src/app/api/ext/whatsapp/send-message src/app/api/ext/whatsapp/send-message/__tests__
git commit -m "$(cat <<'EOF'
feat(whatsapp): POST /api/ext/whatsapp/send-message REST endpoint

Bearer-authed thin wrapper over sendViaAgentKey. Body is JSON with
optional clientId or projectId, required body, optional mentions.
Error codes from sendViaAgentKey map to HTTP status:

  MISSING_TARGET / NOT_FOUND / NO_GROUP / AMBIGUOUS / BAD_BODY /
  WRONG_PROVIDER  -> 400
  RATE_LIMIT      -> 429 (retryAfterSec preserved in body)
  SEND_FAILED     -> 502 (upstream Whapi error passed through)

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: REST endpoint `GET /api/ext/whatsapp/clients`

Thin wrapper over `listClientsWithWhatsapp`. Bearer auth, JSON response.

**Files:**
- Create: `src/app/api/ext/whatsapp/clients/route.ts`
- Create: `src/app/api/ext/whatsapp/clients/__tests__/route.test.ts`

**Interfaces:**
- Consumes: `validateApiKeyDetails` (Task 1), `listClientsWithWhatsapp` (Task 3).
- Produces: `GET` handler.

- [ ] **Step 1: Write the failing test**

Create `src/app/api/ext/whatsapp/clients/__tests__/route.test.ts`:

```ts
/**
 * @jest-environment node
 */
jest.mock("@/lib/api-auth", () => ({
  validateApiKeyDetails: jest.fn(),
  unauthorizedResponse: () => new Response(null, { status: 401 }),
}));

jest.mock("@/lib/whatsapp/agent-send", () => ({
  listClientsWithWhatsapp: jest.fn(),
}));

import { GET } from "../route";
import { validateApiKeyDetails } from "@/lib/api-auth";
import { listClientsWithWhatsapp } from "@/lib/whatsapp/agent-send";

const authMock = validateApiKeyDetails as jest.Mock;
const listMock = listClientsWithWhatsapp as jest.Mock;

function req(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/ext/whatsapp/clients", {
    method: "GET",
    headers,
  });
}

beforeEach(() => {
  authMock.mockReset();
  listMock.mockReset();
});

describe("GET /api/ext/whatsapp/clients", () => {
  it("returns 401 without valid bearer", async () => {
    authMock.mockResolvedValue(null);
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("returns the client list on happy path", async () => {
    authMock.mockResolvedValue({
      id: "k1",
      createdBy: { id: "u1", name: "A", email: "a@x.com" },
    });
    listMock.mockResolvedValue([
      {
        clientId: "cln1",
        clientName: "Acme",
        projectId: "prj1",
        projectName: "Acme SEO",
        groupName: "Acme Support",
        groupJid: "A@g.us",
        provider: "whapi",
      },
    ]);
    const res = await GET(req());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      clients: [
        {
          clientId: "cln1",
          clientName: "Acme",
          projectId: "prj1",
          projectName: "Acme SEO",
          groupName: "Acme Support",
          groupJid: "A@g.us",
          provider: "whapi",
        },
      ],
    });
  });

  it("returns empty array when nothing linked", async () => {
    authMock.mockResolvedValue({
      id: "k1",
      createdBy: { id: "u1", name: "A", email: "a@x.com" },
    });
    listMock.mockResolvedValue([]);
    const res = await GET(req());
    const json = await res.json();
    expect(json).toEqual({ ok: true, clients: [] });
  });
});
```

- [ ] **Step 2: Run to confirm fail**

Run: `npx jest src/app/api/ext/whatsapp/clients/__tests__/route.test.ts`

Expected: 3 fails — route missing.

- [ ] **Step 3: Implement the route**

Create `src/app/api/ext/whatsapp/clients/route.ts`:

```ts
import { NextResponse } from "next/server";
import { validateApiKeyDetails, unauthorizedResponse } from "@/lib/api-auth";
import { listClientsWithWhatsapp } from "@/lib/whatsapp/agent-send";

export async function GET(req: Request): Promise<Response> {
  const apiKey = await validateApiKeyDetails(req);
  if (!apiKey) return unauthorizedResponse();
  const clients = await listClientsWithWhatsapp();
  return NextResponse.json({ ok: true, clients });
}
```

- [ ] **Step 4: Run tests to confirm green**

Run: `npx jest src/app/api/ext/whatsapp/clients/__tests__/route.test.ts`

Expected: All 3 pass.

- [ ] **Step 5: TypeScript check**

Run: `npx tsc --noEmit`

Expected: no errors.

- [ ] **Step 6: Commit (await user approval)**

```bash
git add src/app/api/ext/whatsapp/clients src/app/api/ext/whatsapp/clients/__tests__
git commit -m "$(cat <<'EOF'
feat(whatsapp): GET /api/ext/whatsapp/clients discovery endpoint

Returns { ok: true, clients: WaTarget[] } listing clients whose
linked project has a WhatsappGroup row. Ordered alphabetically by
client name. Bearer-authed via validateApiKeyDetails.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: MCP tools registration

Register `send_whatsapp_message` and `list_clients_with_whatsapp` in the existing MCP server. Delegate to the same `sendViaAgentKey` / `listClientsWithWhatsapp` functions so both surfaces share behavior.

**Files:**
- Modify: `src/app/api/mcp/route.ts` (append two `server.tool(...)` blocks; import `validateApiKeyDetails`, `sendViaAgentKey`, `listClientsWithWhatsapp`)

**Interfaces:**
- Consumes: `validateApiKeyDetails`, `sendViaAgentKey`, `listClientsWithWhatsapp`.
- Produces: two new MCP tools discoverable to any connected MCP client.

- [ ] **Step 1: Find the anchor point in `route.ts`**

Run: `grep -n "^  );" src/app/api/mcp/route.ts | tail -5`

Look for the last `server.tool(...)` block. Confirm it closes with `);`. The new tools go immediately after the last existing tool, before any transport / handler wiring.

- [ ] **Step 2: Add imports at the top of `route.ts`**

Locate the existing imports section (top of the file). Add:

```ts
import { validateApiKeyDetails } from "@/lib/api-auth";
import {
  sendViaAgentKey,
  listClientsWithWhatsapp,
} from "@/lib/whatsapp/agent-send";
```

- [ ] **Step 3: Register `send_whatsapp_message`**

Immediately after the last existing `server.tool(...)` block (before the transport wiring), add:

```ts
// ── send_whatsapp_message ────────────────────────────────────────────────
server.tool(
  "send_whatsapp_message",
  "Send a text message to a client's linked WhatsApp group. Provide either clientId (from the Agents module) OR projectId; both accepted, but must resolve to the same group. Body supports @<phone> mentions. Rate-limited to 3 sends/min and 20 sends/hour per client. Returns the message row id on success.",
  {
    clientId: z
      .string()
      .optional()
      .describe(
        "Client ID from the Agents module (either this or projectId required)"
      ),
    projectId: z
      .string()
      .optional()
      .describe("Project ID (either this or clientId required)"),
    body: z
      .string()
      .min(1)
      .max(4000)
      .describe("Message body (1..4000 chars). Supports @<phone> mentions."),
    mentions: z
      .array(z.string())
      .optional()
      .describe("Optional explicit list of phone numbers to mention"),
  },
  async (input, extra) => {
    // MCP request context carries the raw fetch Request in extra.request.
    const request = (extra as { request?: Request }).request;
    if (!request) return err("Internal: MCP request context missing");

    const apiKey = await validateApiKeyDetails(request);
    if (!apiKey) return err("Unauthorized");

    const result = await sendViaAgentKey({
      apiKey,
      clientId: input.clientId,
      projectId: input.projectId,
      body: input.body,
      mentions: input.mentions,
    });

    if (result.ok) return ok(result);
    return err(result.error);
  }
);

// ── list_clients_with_whatsapp ───────────────────────────────────────────
server.tool(
  "list_clients_with_whatsapp",
  "List all clients whose linked project has a WhatsApp group configured. Use this to translate a client name into the ID needed for send_whatsapp_message.",
  {},
  async (_input, extra) => {
    const request = (extra as { request?: Request }).request;
    if (!request) return err("Internal: MCP request context missing");
    const apiKey = await validateApiKeyDetails(request);
    if (!apiKey) return err("Unauthorized");
    const clients = await listClientsWithWhatsapp();
    return ok(clients);
  }
);
```

**Verify** the `ok` / `err` helper names match what's already in the file (they are `function ok(data)` and `function err(message)` returning `{ content: [...], isError? }` per lines 68-73). Same imports and same tool-registration signature as the surrounding tools (`server.tool(name, description, zodShape, handler)`).

- [ ] **Step 4: TypeScript check**

Run: `npx tsc --noEmit`

Expected: no errors. If the `extra` typing complains, check the MCP SDK's `RequestHandlerExtra` type — the request field is available but may need casting; the `(extra as { request?: Request }).request` pattern above sidesteps a strict-mode issue.

- [ ] **Step 5: Quick sanity — run the whole test suite**

Run: `npx jest`

Expected: no regressions. New tools aren't tested here (they're covered by Tasks 3-5 via delegation); manual verification lives in Task 8.

- [ ] **Step 6: Commit (await user approval)**

```bash
git add src/app/api/mcp/route.ts
git commit -m "$(cat <<'EOF'
feat(whatsapp): register send_whatsapp_message + list_clients MCP tools

Two new MCP tools bring the send + discovery surface to Claude Code.
Both delegate to sendViaAgentKey / listClientsWithWhatsapp so all
behavior (auth, rate limiting, target resolution, attribution)
matches the REST endpoints exactly.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 7: API docs page update

Document the 2 new MCP tools + 2 REST endpoints on `/admin/settings` → API Docs tab. Matches the existing pattern for `create_email_template`, `create_template`, etc.

**Files:**
- Modify: `src/components/admin/api-docs-content.tsx`

**Interfaces:**
- Consumes: nothing (static content component).
- Produces: nothing importable — just UI docs.

- [ ] **Step 1: Locate the tools grid + count badge**

Open `src/components/admin/api-docs-content.tsx`. Search for `create_email_template` or a similar recent tool entry. Note the exact JSX shape used (name, description, example). Also find the current tool count badge (search for `24 tools` or similar).

- [ ] **Step 2: Add entries for the 2 new MCP tools**

Following the existing pattern, add two entries after the existing tool grid entries. Copy the shape of the closest existing tool for consistency (usually a `<Card>` with a heading, description, and code example). The two entries:

```tsx
{
  name: "send_whatsapp_message",
  category: "WhatsApp",
  description:
    "Send a text message to a client's linked WhatsApp group. Rate-limited to 3/min and 20/hour per client.",
  example: {
    input: {
      clientId: "cln_...",
      body: "Weekly summary: shipped feature X, in progress on Y.",
    },
    output: {
      ok: true,
      messageId: "wa-row-...",
      groupName: "Acme Support",
    },
  },
},
{
  name: "list_clients_with_whatsapp",
  category: "WhatsApp",
  description:
    "List clients whose linked project has a WhatsApp group. Use to look up client IDs for send_whatsapp_message.",
  example: {
    input: {},
    output: [
      {
        clientId: "cln_...",
        clientName: "Acme Corp",
        projectId: "prj_...",
        projectName: "Acme SEO",
        groupName: "Acme Support",
        groupJid: "12345@g.us",
        provider: "whapi",
      },
    ],
  },
},
```

Adjust field names to match the actual data structure this file uses (may be an array in a `const` at the top of the file, or JSX cards directly — inspect and match).

- [ ] **Step 3: Bump the tool count badge**

If the file has a `tools: 24` or a hard-coded `<Badge>24 tools</Badge>`, bump it to `26`. Also update any surrounding copy (e.g., "24 tools available") if present.

- [ ] **Step 4: Add REST endpoint entries**

Find where REST endpoints are documented (usually a separate section from MCP tools). Add:

**`POST /api/ext/whatsapp/send-message`**
- Description: Same as the MCP tool, plus HTTP status codes.
- Request body: `{ clientId?: string, projectId?: string, body: string, mentions?: string[] }`
- Response: `{ ok: true, messageId, groupName }` or `{ ok: false, error, code, retryAfterSec? }`
- Status codes: 200 (ok), 400 (validation/target errors), 401 (auth), 429 (rate limit), 502 (Whapi failure)

**`GET /api/ext/whatsapp/clients`**
- Description: List WhatsApp-linked clients.
- Response: `{ ok: true, clients: WaTarget[] }`

- [ ] **Step 5: TypeScript check**

Run: `npx tsc --noEmit`

Expected: no errors.

- [ ] **Step 6: Manual smoke (hand off to user)**

Since the user runs `npm run dev` themselves per their CLAUDE.md, they should visit `/admin/settings` → API Docs tab and confirm the 2 new MCP tools + 2 REST endpoints appear correctly styled.

- [ ] **Step 7: Commit (await user approval)**

```bash
git add src/components/admin/api-docs-content.tsx
git commit -m "$(cat <<'EOF'
docs(admin): document send_whatsapp_message + list_clients tools

Adds MCP tool entries + REST endpoint entries for the new WhatsApp
send surface. Bumps the tool count badge accordingly.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 8: End-to-end manual verification

This task ships no code — it's the gate before merging.

- [ ] **Step 1: Create an API key**

Visit `/admin/settings` → API Keys tab. Create a key named `"Claude Code — <your name>"`. Copy the raw key value (shown once).

- [ ] **Step 2: Wire it into Claude Code**

In your Claude Code MCP config, add MagnetOS as a server. Use the raw key via the `?api_key=` query fallback if your MCP client doesn't support custom headers:

```
https://magnetos.io/api/mcp?api_key=<the-key>
```

Restart Claude Code so the new MCP server loads.

- [ ] **Step 3: Discovery**

Ask Claude Code: `"list my WhatsApp-linked clients"`.

Expected: the agent calls `list_clients_with_whatsapp` and returns your linked clients. Each entry should show `clientId`, `clientName`, `groupName`, and `provider: "whapi"`.

- [ ] **Step 4: Send by clientId**

Ask Claude Code: `"send 'Test from Claude Code MCP' to <one of the listed client names>"`.

Expected:
- Agent calls `send_whatsapp_message` with the resolved `clientId`.
- Message arrives in the WhatsApp group on the recipient's phone.
- Message appears in the MagnetOS chat panel for that project, right-aligned (outbound), with sender label `"<your name> (via Claude Code)"`.
- Railway HTTP Logs show `POST /api/mcp 200`.

- [ ] **Step 5: Send by projectId**

Ask Claude Code: `"send 'Second test' via projectId <projectId>"` (paste the ID from step 3).

Expected: same success path, no client lookup required.

- [ ] **Step 6: Rate limit trigger**

Ask Claude Code: `"send 5 quick test messages to <client>, each with a different suffix"`.

Expected:
- Messages 1-3 succeed.
- Message 4 (or 5) returns an error containing `Rate limit: 3/min exceeded. Retry after Xs.` with `X` in the range 40-59.
- Claude Code should surface the error verbatim to you.

- [ ] **Step 7: REST endpoint smoke**

From your local terminal:

```bash
curl -X POST https://magnetos.io/api/ext/whatsapp/send-message \
  -H "Authorization: Bearer <the-key>" \
  -H "Content-Type: application/json" \
  -d '{"clientId":"<from step 3>","body":"REST endpoint test"}'
```

Expected: `{"ok":true,"messageId":"...","groupName":"..."}` and the message arrives in the group.

Then:

```bash
curl https://magnetos.io/api/ext/whatsapp/clients \
  -H "Authorization: Bearer <the-key>"
```

Expected: `{"ok":true,"clients":[...]}` matching step 3's list.

- [ ] **Step 8: Ambiguous target**

Pick two clients whose linked projects are different (each with a WA group). From `curl`, call:

```bash
curl -X POST https://magnetos.io/api/ext/whatsapp/send-message \
  -H "Authorization: Bearer <the-key>" \
  -H "Content-Type: application/json" \
  -d '{"clientId":"<client A id>","projectId":"<project B id>","body":"amb"}'
```

Expected: `400 Bad Request`, body `{"ok":false,"error":"clientId and projectId resolve to different groups","code":"AMBIGUOUS"}`.

- [ ] **Step 9: No code commit needed**

This task only verifies. If polish issues surface, ship them as their own micro-commits.

---

## Self-review

**Spec coverage check:**
- Send-only, text-only → Tasks 3, 4, 6 (body validation lives in `sendViaAgentKey`, wrapped everywhere).
- Address by clientId OR projectId → Task 3 (resolution logic + ambiguity guard).
- Attribution format → Task 3 (`attributionName` helper).
- Rate limits 3/min + 20/hour → Task 2 (limiter) + Task 3 (call site).
- Surface: MCP + REST both → Task 4 (REST send) + Task 5 (REST clients) + Task 6 (MCP tools).
- Discovery tool `list_clients_with_whatsapp` → Task 3 (function) + Task 5 (REST) + Task 6 (MCP).
- Auth: reuses `AgentAccessKey` → Task 1 (details helper) + all consuming tasks.
- Ambiguous target throws → Task 3 test + Task 4 test (400).
- No schema changes → confirmed.
- Fixed sender label (no per-key custom) → confirmed in Task 3 (`attributionName` is server-only).

**Placeholder scan:** No `TBD`, no `TODO`, no "implement later." One `TODO(multi-replica)` comment marker in Task 2's implementation is a code annotation being documented in a real file, not a plan placeholder.

**Type consistency:** `AgentSendResult` (with the `code` enum) is defined in Task 3 and consumed in Task 4 (`CODE_TO_STATUS` map covers exactly the 8 codes). `WaTarget` is defined in Task 3 and consumed in Task 5 (`{ ok: true, clients: WaTarget[] }`). `validateApiKeyDetails` return shape is defined in Task 1 and used in Tasks 4, 5, 6 identically.

**File count:** 4 new (rate-limit, agent-send, 2 REST routes) + 2 modified (mcp route, api-docs) + 5 test files (api-auth, rate-limit, agent-send, send-message route, clients route).

---

## Execution handoff

Plan complete and saved to `docs/superpowers/plans/2026-06-16-whatsapp-mcp-send.md`. Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration. Good fit here because Tasks 1-5 have very clear inputs/outputs (interfaces block) so a fresh subagent can pick each up cold.

**2. Inline Execution** — Run tasks in this session with checkpoints. Faster per step but more context overhead.

Which approach?
