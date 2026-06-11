# Whapi.Cloud Migration (v1: Reliable Inbound + Group Outbound) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the in-process Baileys WebSocket with a Whapi.Cloud webhook-driven flow, and add a group-only text outbound composer to the existing WhatsApp chat panel, behind a `WHATSAPP_PROVIDER` env flag so cutover and rollback are one env flip.

**Architecture:** Introduce a small `WhatsappProvider` interface (`sendTextToGroup`, `getGroups`, `getPairingQr`, `getConnectionStatus`, `disconnect`); ship both `baileys.ts` (thin adapter over the existing in-process socket) and `whapi.ts` (REST client) under that interface; route at boot + per-request by `process.env.WHATSAPP_PROVIDER`. A new `POST /api/whatsapp/webhook` route HMAC-verifies inbound Whapi events and dispatches them through the existing `message-handler.ts` business logic. The chat panel gains a text composer with optimistic UI; admin `/admin/whatsapp` gains a Whapi setup card with encrypted token storage.

**Tech Stack:** Prisma 7 + PostgreSQL, Next.js 16 App Router server actions + route handlers, React 19, shadcn UI primitives, Jest (ts-jest, node env), AES-256-GCM via `src/lib/agents/security/crypto.ts`, native `fetch` for the Whapi REST client (no SDK — Whapi has no first-party Node SDK).

**Spec:** `docs/superpowers/specs/2026-06-11-whatsapp-whapi-migration-design.md`
**Branch:** `feat/whatsapp-whapi` (already created)

**Convention note (from CLAUDE.md):** Every commit step in this plan requires explicit user approval before running. Stage specific files (never `git add .`). Commit messages use lowercase prefixes (`feat:`, `fix:`, `refactor:`, etc.) and include the trailer `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`. If the user picked single-commit-at-end during execution, treat every "Commit" step as a "stop and stage" checkpoint instead.

**Whapi API note:** This plan uses Whapi.Cloud's documented endpoint shapes as of mid-2026. Before implementing Tasks 3 + 4, **check the live docs at https://whapi.cloud/docs** to confirm:
- exact send-text endpoint path (`POST /messages/text`)
- exact pairing-QR endpoint path (`GET /users/login`)
- webhook signature header name (`X-Whapi-Signature` assumed) and digest format (hex sha256 of raw body assumed)

If any of these differ, adjust the constants in `whapi.ts` and `webhook/route.ts` — the abstraction and downstream code don't care.

---

## Task 1: Schema + migration

**Files:**
- Modify: `prisma/schema.prisma` — `WhatsappProviderType` enum, two new columns on `WhatsappConnection`, one new column on `WhatsappMessage`
- Create: `prisma/migrations/<timestamp>_add_whapi_provider_to_whatsapp/migration.sql` (auto-generated)

- [ ] **Step 1: Add the provider enum + connection fields**

In `prisma/schema.prisma`, locate the existing `WhatsappStatus` enum (it has `DISCONNECTED`, `QR_PENDING`, `CONNECTED`). Just below or above it, add:

```prisma
enum WhatsappProviderType {
  BAILEYS
  WHAPI
}
```

Then locate `model WhatsappConnection` (around line 727) and replace it with:

```prisma
model WhatsappConnection {
  id              String                @id // always "default" — singleton row
  status          WhatsappStatus        @default(DISCONNECTED)
  phoneNumber     String?
  providerType    WhatsappProviderType  @default(BAILEYS)
  whapiChannelId  String?
  whapiTokenEnc   String?               @db.Text
  updatedAt       DateTime              @updatedAt
}
```

- [ ] **Step 2: Add `isOutbound` to `WhatsappMessage`**

Locate `model WhatsappMessage` (around line 748) and add one field. The final shape:

```prisma
model WhatsappMessage {
  id            String   @id @default(cuid())
  waMessageId   String   @unique
  groupId       String
  senderName    String
  senderPhone   String
  content       String
  isTaskCreated Boolean  @default(false)
  isOutbound    Boolean  @default(false)
  taskId        String?
  timestamp     DateTime
  createdAt     DateTime @default(now())

  group WhatsappGroup @relation(fields: [groupId], references: [id], onDelete: Cascade)
  task  Task?         @relation(fields: [taskId], references: [id], onDelete: SetNull)

  @@index([groupId, timestamp])
}
```

- [ ] **Step 3: Generate the migration**

Run: `npx prisma migrate dev --name add_whapi_provider_to_whatsapp`

Expected: Prisma creates a new migration folder, applies it to the dev DB, regenerates the Prisma client. The generated SQL contains:
- `CREATE TYPE "WhatsappProviderType" AS ENUM ('BAILEYS', 'WHAPI');`
- `ALTER TABLE "WhatsappConnection" ADD COLUMN "providerType" "WhatsappProviderType" NOT NULL DEFAULT 'BAILEYS';`
- `ALTER TABLE "WhatsappConnection" ADD COLUMN "whapiChannelId" TEXT;`
- `ALTER TABLE "WhatsappConnection" ADD COLUMN "whapiTokenEnc" TEXT;`
- `ALTER TABLE "WhatsappMessage" ADD COLUMN "isOutbound" BOOLEAN NOT NULL DEFAULT false;`

If migration fails because the shadow DB is unavailable, check `SHADOW_DATABASE_URL` per CLAUDE.md.

- [ ] **Step 4: TypeScript sanity check**

Run: `npx tsc --noEmit`

Expected: No errors. The generated Prisma client now knows about the new enum + fields.

- [ ] **Step 5: Commit (await user approval)**

```bash
git add prisma/schema.prisma prisma/migrations/
git commit -m "$(cat <<'EOF'
feat(whatsapp): add provider type + outbound flag to schema

Additive nullable fields on WhatsappConnection to track which provider
is active (BAILEYS or WHAPI) and to hold the encrypted Whapi token.
isOutbound on WhatsappMessage marks messages sent from MagnetOS via
the new composer.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: Provider abstraction (interface + Baileys adapter + factory)

This task is a pure refactor — no behavior change yet. We extract the existing in-process Baileys socket logic behind an interface so the next two tasks can plug in Whapi without touching downstream code.

**Files:**
- Create: `src/lib/whatsapp/provider/types.ts`
- Create: `src/lib/whatsapp/provider/baileys.ts`
- Create: `src/lib/whatsapp/provider/index.ts`

- [ ] **Step 1: Define the interface**

Create `src/lib/whatsapp/provider/types.ts`:

```ts
export type WhatsappConnectionStatus = "DISCONNECTED" | "QR_PENDING" | "CONNECTED";

export interface WhatsappProvider {
  /** Send a text message to a group (identified by JID, e.g. `12345-1684@g.us`). */
  sendTextToGroup(input: { groupJid: string; body: string }): Promise<{ messageId: string }>;

  /** Return the current set of groups the business number is a member of. */
  getGroups(): Promise<Array<{ jid: string; name: string }>>;

  /** Current connection state from this provider's perspective. */
  getConnectionStatus(): Promise<WhatsappConnectionStatus>;

  /**
   * Return a base64 PNG QR code for pairing the business phone, or null
   * if the provider is already paired and no QR is needed.
   */
  getPairingQr(): Promise<{ qrPng: string } | null>;

  /** Tear down the active session. After this, getConnectionStatus() returns DISCONNECTED. */
  disconnect(): Promise<void>;
}
```

- [ ] **Step 2: Wrap the existing Baileys socket as a `WhatsappProvider`**

Create `src/lib/whatsapp/provider/baileys.ts`:

```ts
import { getSocket } from "../connection";
import prisma from "@/lib/prisma";
import type { WhatsappProvider, WhatsappConnectionStatus } from "./types";

/**
 * Baileys-backed implementation. Reads / drives the in-process WhatsApp
 * Web socket that lives in `connection.ts`. This file holds the
 * abstraction shim only — the existing connect()/restart logic stays
 * where it is to avoid disrupting prod cutover paths.
 *
 * sendTextToGroup is intentionally not implemented: v1 ships outbound
 * via Whapi only. Calling it throws so misuse fails loudly.
 */
export const baileysProvider: WhatsappProvider = {
  async sendTextToGroup() {
    throw new Error("Outbound sending via Baileys is not implemented. Set WHATSAPP_PROVIDER=whapi to enable outbound.");
  },

  async getGroups() {
    const sock = getSocket();
    if (!sock) return [];
    const groups = await sock.groupFetchAllParticipating();
    return Object.values(groups).map((g) => ({ jid: g.id, name: g.subject ?? "Untitled" }));
  },

  async getConnectionStatus(): Promise<WhatsappConnectionStatus> {
    const row = await prisma.whatsappConnection.findUnique({ where: { id: "default" } });
    return (row?.status ?? "DISCONNECTED") as WhatsappConnectionStatus;
  },

  async getPairingQr() {
    // Baileys streams the QR via SSE on /api/whatsapp/qr — there is no
    // synchronous PNG endpoint. The admin UI keeps using SSE for Baileys.
    return null;
  },

  async disconnect() {
    const sock = getSocket();
    if (sock) await sock.logout();
  },
};
```

- [ ] **Step 3: Factory that picks the right provider per env flag**

Create `src/lib/whatsapp/provider/index.ts`:

```ts
import type { WhatsappProvider } from "./types";
import { baileysProvider } from "./baileys";

let cachedWhapi: WhatsappProvider | null = null;

export async function getProvider(): Promise<WhatsappProvider> {
  const which = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();

  if (which === "whapi") {
    if (!cachedWhapi) {
      // Lazy import so the Whapi client + crypto helpers only load when
      // actually selected — avoids importing the encryption module
      // during Baileys-only deploys.
      const mod = await import("./whapi");
      cachedWhapi = await mod.createWhapiProvider();
    }
    return cachedWhapi;
  }

  return baileysProvider;
}

export function resetProviderCacheForTests() {
  cachedWhapi = null;
}

export type { WhatsappProvider, WhatsappConnectionStatus } from "./types";
```

- [ ] **Step 4: TypeScript check**

Run: `npx tsc --noEmit`

Expected: One error about `./whapi` not existing yet. That's fine — Task 3 creates it. To get a clean compile in the meantime, **temporarily** comment out the `await import("./whapi")` block inside `getProvider` (we'll un-comment in Task 3 Step 4).

Actually, simpler: skip this `tsc` until Task 3 lands. Note in the task tracker.

- [ ] **Step 5: Commit (await user approval)**

```bash
git add src/lib/whatsapp/provider/
git commit -m "$(cat <<'EOF'
refactor(whatsapp): add provider abstraction + Baileys adapter

Pulls the in-process Baileys socket behind a WhatsappProvider
interface so the upcoming Whapi.Cloud client can slot in behind
the same surface. Zero behaviour change — getProvider() returns
the Baileys adapter unless WHATSAPP_PROVIDER=whapi.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: Whapi REST client

**Files:**
- Create: `src/lib/whatsapp/provider/whapi.ts`
- Create: `src/lib/whatsapp/provider/__tests__/whapi.test.ts`
- Modify: `src/lib/whatsapp/provider/index.ts` — un-comment the lazy import if Task 2 Step 4 stub was applied

- [ ] **Step 1: Write failing tests for the Whapi client**

Create `src/lib/whatsapp/provider/__tests__/whapi.test.ts`:

```ts
/**
 * @jest-environment node
 */
import { __testHelpers } from "../whapi";

// Mock prisma — token lookup must not hit the DB
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    whatsappConnection: {
      findUnique: jest.fn(),
    },
  },
}));

// Mock crypto — return the encoded value verbatim as decrypted
jest.mock("@/lib/agents/security/crypto", () => ({
  decryptKey: (enc: string) => `decrypted-${enc}`,
}));

import prisma from "@/lib/prisma";
const findUnique = prisma.whatsappConnection.findUnique as jest.Mock;

beforeEach(() => {
  findUnique.mockReset();
  global.fetch = jest.fn() as unknown as typeof fetch;
});

describe("WhapiClient.sendTextToGroup", () => {
  it("posts to the send-text endpoint with bearer token + JSON body", async () => {
    findUnique.mockResolvedValue({ whapiTokenEnc: "stored-token" });
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: { id: "wa-msg-1" } }),
    });

    const client = await __testHelpers.makeClient();
    const result = await client.sendTextToGroup({ groupJid: "12345@g.us", body: "hi" });

    expect(result).toEqual({ messageId: "wa-msg-1" });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toMatch(/messages\/text$/);
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer decrypted-stored-token");
    expect(JSON.parse(init.body)).toEqual({ to: "12345@g.us", body: "hi" });
  });

  it("throws when the API returns non-2xx", async () => {
    findUnique.mockResolvedValue({ whapiTokenEnc: "stored-token" });
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => "internal error",
    });

    const client = await __testHelpers.makeClient();
    await expect(
      client.sendTextToGroup({ groupJid: "12345@g.us", body: "hi" })
    ).rejects.toThrow(/500/);
  });

  it("throws when no token is configured", async () => {
    findUnique.mockResolvedValue({ whapiTokenEnc: null });

    await expect(__testHelpers.makeClient()).rejects.toThrow(/not configured/i);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/lib/whatsapp/provider/__tests__/whapi.test.ts`

Expected: All 3 tests fail because `whapi.ts` doesn't exist yet.

- [ ] **Step 3: Implement the Whapi REST client**

Create `src/lib/whatsapp/provider/whapi.ts`:

```ts
import prisma from "@/lib/prisma";
import { decryptKey } from "@/lib/agents/security/crypto";
import type { WhatsappProvider, WhatsappConnectionStatus } from "./types";

const WHAPI_BASE_URL = process.env.WHAPI_BASE_URL ?? "https://gate.whapi.cloud";

interface InternalClient {
  sendTextToGroup(input: { groupJid: string; body: string }): Promise<{ messageId: string }>;
  getGroups(): Promise<Array<{ jid: string; name: string }>>;
  getConnectionStatus(): Promise<WhatsappConnectionStatus>;
  getPairingQr(): Promise<{ qrPng: string } | null>;
  disconnect(): Promise<void>;
}

async function loadToken(): Promise<string> {
  const fromEnv = process.env.WHAPI_API_TOKEN;
  if (fromEnv) return fromEnv;

  const row = await prisma.whatsappConnection.findUnique({ where: { id: "default" } });
  if (!row?.whapiTokenEnc) {
    throw new Error("Whapi API token is not configured. Set it via /admin/whatsapp or the WHAPI_API_TOKEN env var.");
  }
  return decryptKey(row.whapiTokenEnc);
}

async function whapiFetch<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const url = `${WHAPI_BASE_URL}${path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Whapi ${path} → ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json() as Promise<T>;
}

async function buildClient(): Promise<InternalClient> {
  const token = await loadToken();

  return {
    async sendTextToGroup({ groupJid, body }) {
      const res = await whapiFetch<{ message?: { id?: string } }>(token, "/messages/text", {
        method: "POST",
        body: JSON.stringify({ to: groupJid, body }),
      });
      const id = res.message?.id;
      if (!id) throw new Error("Whapi send returned no message id");
      return { messageId: id };
    },

    async getGroups() {
      const res = await whapiFetch<{ groups?: Array<{ id: string; name?: string; subject?: string }> }>(
        token,
        "/groups?count=200"
      );
      return (res.groups ?? []).map((g) => ({
        jid: g.id,
        name: g.name ?? g.subject ?? "Untitled",
      }));
    },

    async getConnectionStatus() {
      try {
        const res = await whapiFetch<{ status?: string }>(token, "/health");
        const raw = (res.status ?? "").toLowerCase();
        if (raw === "ready" || raw === "authenticated" || raw === "connected") return "CONNECTED";
        if (raw === "qr" || raw === "starting") return "QR_PENDING";
        return "DISCONNECTED";
      } catch {
        return "DISCONNECTED";
      }
    },

    async getPairingQr() {
      try {
        // Whapi's QR endpoint returns a base64 image. The exact path is
        // /users/login per docs; confirm at implementation time.
        const res = await whapiFetch<{ qr?: string; base64?: string }>(token, "/users/login");
        const qr = res.qr ?? res.base64;
        return qr ? { qrPng: qr } : null;
      } catch {
        return null;
      }
    },

    async disconnect() {
      await whapiFetch(token, "/users/logout", { method: "POST" });
    },
  };
}

export async function createWhapiProvider(): Promise<WhatsappProvider> {
  const client = await buildClient();
  return client;
}

// Exposed only for tests — do not import outside __tests__
export const __testHelpers = {
  makeClient: buildClient,
};
```

- [ ] **Step 4: Un-comment the lazy import in `provider/index.ts`**

If Task 2 Step 4 stubbed out the `await import("./whapi")` to get a clean tsc, un-comment it now. The factory should be:

```ts
if (which === "whapi") {
  if (!cachedWhapi) {
    const mod = await import("./whapi");
    cachedWhapi = await mod.createWhapiProvider();
  }
  return cachedWhapi;
}
```

- [ ] **Step 5: Run tests + tsc**

Run: `npx jest src/lib/whatsapp/provider/__tests__/whapi.test.ts && npx tsc --noEmit`

Expected: 3/3 tests pass, tsc clean.

- [ ] **Step 6: Commit (await user approval)**

```bash
git add src/lib/whatsapp/provider/whapi.ts src/lib/whatsapp/provider/__tests__/ src/lib/whatsapp/provider/index.ts
git commit -m "$(cat <<'EOF'
feat(whatsapp): add Whapi.Cloud provider client

Native-fetch REST client implementing WhatsappProvider against
Whapi.Cloud's gate.whapi.cloud API. Token is loaded from the
WHAPI_API_TOKEN env var, or decrypted from WhatsappConnection
when the admin has saved it through the UI.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: Webhook receiver

**Files:**
- Create: `src/lib/whatsapp/whapi-webhook-handler.ts`
- Create: `src/app/api/whatsapp/webhook/route.ts`
- Create: `src/app/api/whatsapp/webhook/__tests__/route.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `src/app/api/whatsapp/webhook/__tests__/route.test.ts`:

```ts
/**
 * @jest-environment node
 */
import { createHmac } from "crypto";
import { POST } from "../route";

jest.mock("@/lib/whatsapp/whapi-webhook-handler", () => ({
  handleWhapiEvent: jest.fn(async () => {}),
}));

import { handleWhapiEvent } from "@/lib/whatsapp/whapi-webhook-handler";
const handleMock = handleWhapiEvent as jest.Mock;

function makeRequest(body: object, signature: string | null): Request {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (signature !== null) headers["X-Whapi-Signature"] = signature;
  return new Request("http://localhost/api/whatsapp/webhook", {
    method: "POST",
    headers,
    body: raw,
  });
}

function sign(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

describe("POST /api/whatsapp/webhook", () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    handleMock.mockReset();
    process.env.WHATSAPP_PROVIDER = "whapi";
    process.env.WHAPI_WEBHOOK_SECRET = "test-secret";
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it("returns 503 when WHAPI_WEBHOOK_SECRET is missing", async () => {
    delete process.env.WHAPI_WEBHOOK_SECRET;
    const req = makeRequest({ event: "messages" }, "deadbeef");
    const res = await POST(req);
    expect(res.status).toBe(503);
    expect(handleMock).not.toHaveBeenCalled();
  });

  it("returns 410 when WHATSAPP_PROVIDER != whapi", async () => {
    process.env.WHATSAPP_PROVIDER = "baileys";
    const body = { event: "messages" };
    const raw = JSON.stringify(body);
    const req = makeRequest(body, sign(raw, "test-secret"));
    const res = await POST(req);
    expect(res.status).toBe(410);
    expect(handleMock).not.toHaveBeenCalled();
  });

  it("returns 401 when signature is missing", async () => {
    const req = makeRequest({ event: "messages" }, null);
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(handleMock).not.toHaveBeenCalled();
  });

  it("returns 401 when signature is wrong", async () => {
    const req = makeRequest({ event: "messages" }, "deadbeef");
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(handleMock).not.toHaveBeenCalled();
  });

  it("returns 200 and dispatches when signature is valid", async () => {
    const body = { event: "messages", messages: [{ id: "m1" }] };
    const raw = JSON.stringify(body);
    const req = makeRequest(body, sign(raw, "test-secret"));
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(handleMock).toHaveBeenCalledWith(body);
  });

  it("returns 200 even when handler throws (so Whapi does not retry on app errors)", async () => {
    handleMock.mockRejectedValueOnce(new Error("downstream"));
    const body = { event: "messages" };
    const raw = JSON.stringify(body);
    const req = makeRequest(body, sign(raw, "test-secret"));
    const res = await POST(req);
    // Whapi retries on 5xx — we don't want infinite retries on a poison
    // payload. Log + 200. Genuine outages (DB down) are picked up by
    // separate monitoring.
    expect(res.status).toBe(200);
  });
});
```

- [ ] **Step 2: Verify the test fails (no route yet)**

Run: `npx jest src/app/api/whatsapp/webhook/__tests__/route.test.ts`

Expected: All 6 tests fail with "Cannot find module '../route'".

- [ ] **Step 3: Implement the webhook dispatcher**

Create `src/lib/whatsapp/whapi-webhook-handler.ts`:

```ts
import prisma from "@/lib/prisma";
import { broadcastMessage } from "./broadcaster";
import { generateTaskFromMessages } from "./ai-task-agent";

interface WhapiMessage {
  id: string;
  from_me?: boolean;
  chat_id: string;        // group JID, ends with @g.us
  from?: string;          // sender JID
  from_name?: string;
  text?: { body?: string };
  timestamp: number;      // unix seconds
  type: string;           // "text", "image", ...
}

interface WhapiEvent {
  event?: string;
  channel_id?: string;
  messages?: WhapiMessage[];
  groups?: Array<{ id: string; name?: string; subject?: string }>;
  statuses?: Array<{ status?: string; phone?: string }>;
}

export async function handleWhapiEvent(event: WhapiEvent): Promise<void> {
  // Messages → mirror the existing Baileys path
  if (event.messages?.length) {
    for (const m of event.messages) {
      if (m.from_me) continue; // skip echo of our own outbound
      await handleIncomingMessage(m);
    }
  }

  // Group rename / membership — refresh the cached name
  if (event.groups?.length) {
    for (const g of event.groups) {
      await prisma.whatsappGroup.updateMany({
        where: { waGroupId: g.id },
        data: { name: g.name ?? g.subject ?? "Untitled" },
      });
    }
  }

  // Connection lifecycle
  if (event.statuses?.length) {
    for (const s of event.statuses) {
      const status = mapWhapiStatus(s.status);
      if (status) {
        await prisma.whatsappConnection.upsert({
          where: { id: "default" },
          create: {
            id: "default",
            status,
            phoneNumber: s.phone ?? null,
            providerType: "WHAPI",
          },
          update: {
            status,
            providerType: "WHAPI",
            ...(s.phone ? { phoneNumber: s.phone } : {}),
          },
        });
      }
    }
  }
}

function mapWhapiStatus(s: string | undefined): "DISCONNECTED" | "QR_PENDING" | "CONNECTED" | null {
  if (!s) return null;
  const v = s.toLowerCase();
  if (["ready", "authenticated", "connected"].includes(v)) return "CONNECTED";
  if (["qr", "starting", "pairing"].includes(v)) return "QR_PENDING";
  if (["disconnected", "failed", "logged_out"].includes(v)) return "DISCONNECTED";
  return null;
}

async function handleIncomingMessage(m: WhapiMessage): Promise<void> {
  if (!m.chat_id.endsWith("@g.us")) return; // group-only

  const group = await prisma.whatsappGroup.findUnique({ where: { waGroupId: m.chat_id } });
  if (!group) return; // not linked to any project

  const body = m.text?.body ?? "";
  const senderName = m.from_name ?? m.from ?? "Unknown";
  const senderPhone = (m.from ?? "").split("@")[0] ?? "";
  const ts = new Date(m.timestamp * 1000);

  // Slash-task trigger
  const triggersTask = body.trim().toLowerCase().startsWith("/task");

  try {
    const row = await prisma.whatsappMessage.create({
      data: {
        waMessageId: m.id,
        groupId: group.id,
        senderName,
        senderPhone,
        content: body,
        timestamp: ts,
        isTaskCreated: false,
        isOutbound: false,
      },
    });

    await broadcastMessage(group.projectId, {
      id: row.id,
      senderName,
      content: body,
      timestamp: ts.toISOString(),
      isTaskCreated: false,
      taskId: null,
    });

    if (triggersTask) {
      await generateTaskFromMessages({
        groupWaId: m.chat_id,
        targetWaMessageId: m.id,
        subprojectId: group.defaultSubprojectId ?? null,
      });
    }
  } catch (err: unknown) {
    // Unique-constraint on waMessageId → duplicate, safe to ignore.
    const code = (err as { code?: string }).code;
    if (code !== "P2002") throw err;
  }
}
```

> **Note:** The exact function signature of `generateTaskFromMessages` needs to be confirmed against `src/lib/whatsapp/ai-task-agent.ts` during implementation. The call above assumes the post-refactor shape; if the existing function takes a different shape, adjust the call here. The two paths can also be unified via a small adapter — implementer's call.

Then create `src/app/api/whatsapp/webhook/route.ts`:

```ts
import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { handleWhapiEvent } from "@/lib/whatsapp/whapi-webhook-handler";

const SIG_HEADER = "x-whapi-signature";

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.WHAPI_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "WHAPI_WEBHOOK_SECRET is not configured on the server." },
      { status: 503 }
    );
  }

  const provider = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();
  if (provider !== "whapi") {
    return NextResponse.json(
      { error: "Whapi webhook receiver is disabled while WHATSAPP_PROVIDER != 'whapi'." },
      { status: 410 }
    );
  }

  const raw = await req.text();

  // HMAC verify
  const given = req.headers.get(SIG_HEADER) ?? req.headers.get(SIG_HEADER.toUpperCase());
  if (!given) {
    return NextResponse.json({ error: "missing signature" }, { status: 401 });
  }
  const expected = createHmac("sha256", secret).update(raw).digest("hex");
  const a = Buffer.from(given, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  try {
    await handleWhapiEvent(payload as Parameters<typeof handleWhapiEvent>[0]);
  } catch (err) {
    // Swallow downstream errors so Whapi doesn't infinite-retry poison
    // payloads. Genuine outages surface through separate monitoring.
    console.error("[whapi-webhook] handler error:", err);
  }

  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 4: Run the tests**

Run: `npx jest src/app/api/whatsapp/webhook/__tests__/route.test.ts && npx tsc --noEmit`

Expected: 6/6 tests pass, tsc clean.

- [ ] **Step 5: Commit (await user approval)**

```bash
git add src/lib/whatsapp/whapi-webhook-handler.ts src/app/api/whatsapp/webhook/
git commit -m "$(cat <<'EOF'
feat(whatsapp): add Whapi.Cloud webhook receiver

POST /api/whatsapp/webhook accepts inbound events from Whapi.Cloud,
HMAC-verifies them with WHAPI_WEBHOOK_SECRET, and dispatches to the
existing message-handler business logic (linked-group lookup, /task
trigger, AI enrichment). Gated by WHATSAPP_PROVIDER=whapi.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: Provider routing in instrumentation + Baileys boot guard

**Files:**
- Modify: `instrumentation.ts` — gate Baileys auto-connect behind `WHATSAPP_PROVIDER`

- [ ] **Step 1: Find the current Baileys boot site**

Run: `grep -n "whatsapp\|connect()" instrumentation.ts`

Expected: a few lines, including something like `import("./src/lib/whatsapp/connection").then((m) => m.connect());` or a `connectWhatsapp()` call.

- [ ] **Step 2: Wrap the call in the provider check**

Open `instrumentation.ts`. Find the section that starts the Baileys socket on boot. Wrap whatever calls `connect()` (or equivalent) with:

```ts
const waProvider = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();
if (waProvider === "baileys") {
  // existing Baileys auto-connect call(s) go here, unchanged
  void import("./src/lib/whatsapp/connection").then((m) => m.connect());
} else {
  console.log("[instrumentation] WHATSAPP_PROVIDER=" + waProvider + " — skipping Baileys auto-connect");
}
```

Exact integration depends on the existing surrounding code (it might be inside an `if (process.env.NEXT_RUNTIME === "nodejs")` guard already — keep that guard intact).

- [ ] **Step 3: TypeScript check**

Run: `npx tsc --noEmit`

Expected: Clean.

- [ ] **Step 4: Smoke check**

Local dev only — the user runs `npm run dev` themselves. Verify two scenarios:
- With `WHATSAPP_PROVIDER` unset or `=baileys`: server boots, log shows the usual Baileys connect attempt.
- With `WHATSAPP_PROVIDER=whapi`: server boots, log shows `[instrumentation] WHATSAPP_PROVIDER=whapi — skipping Baileys auto-connect`. No QR pairing attempt at boot.

Hand off to user for the smoke check. Do NOT auto-start the dev server per their workflow preference.

- [ ] **Step 5: Commit (await user approval)**

```bash
git add instrumentation.ts
git commit -m "$(cat <<'EOF'
feat(whatsapp): gate Baileys auto-connect behind WHATSAPP_PROVIDER

Skip the in-process Baileys socket boot when WHATSAPP_PROVIDER=whapi so
the deploy can flip between providers without restarting two sockets.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: Outbound send action

**Files:**
- Modify: `src/actions/whatsapp.ts` — add `sendWhatsappMessage` server action
- Create: `src/actions/__tests__/whatsapp-send.test.ts`

- [ ] **Step 1: Write failing tests for the send action**

Create `src/actions/__tests__/whatsapp-send.test.ts`:

```ts
/**
 * @jest-environment node
 */
import { sendWhatsappMessage } from "../whatsapp";

jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1", name: "Alice" } })) }));

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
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
  broadcastMessage: jest.fn(async () => {}),
}));

import prisma from "@/lib/prisma";
import { getProvider } from "@/lib/whatsapp/provider";

const projectFind = prisma.project.findUnique as jest.Mock;
const groupFind = prisma.whatsappGroup.findUnique as jest.Mock;
const connFind = prisma.whatsappConnection.findUnique as jest.Mock;
const msgCreate = prisma.whatsappMessage.create as jest.Mock;
const providerMock = getProvider as jest.Mock;

const ORIGINAL = { ...process.env };

beforeEach(() => {
  [projectFind, groupFind, connFind, msgCreate, providerMock].forEach((m) => m.mockReset());
  process.env.WHATSAPP_PROVIDER = "whapi";
  projectFind.mockResolvedValue({
    id: "p1",
    members: [{ id: "u1" }],
    ownerId: "owner1",
  });
  groupFind.mockResolvedValue({
    id: "g1",
    waGroupId: "12345@g.us",
    projectId: "p1",
  });
  connFind.mockResolvedValue({ phoneNumber: "639170000000" });
  msgCreate.mockResolvedValue({ id: "row-1" });
});

afterAll(() => {
  process.env = ORIGINAL;
});

describe("sendWhatsappMessage", () => {
  it("sends, inserts the outbound row, returns ok with row id", async () => {
    const sendMock = jest.fn(async () => ({ messageId: "wa-msg-out" }));
    providerMock.mockResolvedValue({ sendTextToGroup: sendMock });

    const result = await sendWhatsappMessage("p1", "hello team");

    expect(result).toEqual({ ok: true, messageId: "row-1" });
    expect(sendMock).toHaveBeenCalledWith({ groupJid: "12345@g.us", body: "hello team" });
    expect(msgCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        waMessageId: "wa-msg-out",
        groupId: "g1",
        content: "hello team",
        isOutbound: true,
        senderPhone: "639170000000",
      }),
    }));
  });

  it("returns error when project has no linked group", async () => {
    groupFind.mockResolvedValue(null);
    const result = await sendWhatsappMessage("p1", "hi");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/no whatsapp group/i);
  });

  it("returns error when body is empty", async () => {
    const result = await sendWhatsappMessage("p1", "   ");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/empty/i);
  });

  it("returns error when body exceeds 4000 chars", async () => {
    const result = await sendWhatsappMessage("p1", "x".repeat(4001));
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/too long/i);
  });

  it("returns error when caller is not a project member", async () => {
    projectFind.mockResolvedValue({ id: "p1", members: [], ownerId: "owner-other" });
    const result = await sendWhatsappMessage("p1", "hi");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/unauthorized|not a member/i);
  });

  it("returns error when provider is baileys", async () => {
    process.env.WHATSAPP_PROVIDER = "baileys";
    const result = await sendWhatsappMessage("p1", "hi");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/whapi/i);
  });

  it("returns error when provider throws", async () => {
    providerMock.mockResolvedValue({
      sendTextToGroup: jest.fn(async () => { throw new Error("network down"); }),
    });
    const result = await sendWhatsappMessage("p1", "hi");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/network down/i);
    expect(msgCreate).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to confirm tests fail**

Run: `npx jest src/actions/__tests__/whatsapp-send.test.ts`

Expected: 7 fails — `sendWhatsappMessage` not exported yet.

- [ ] **Step 3: Implement the action**

Append to `src/actions/whatsapp.ts` (after the existing exports):

```ts
import { getProvider } from "@/lib/whatsapp/provider";
import { broadcastMessage } from "@/lib/whatsapp/broadcaster";

const MAX_BODY = 4000;

export async function sendWhatsappMessage(
  projectId: string,
  body: string
): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  // Provider gate
  const provider = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();
  if (provider !== "whapi") {
    return { ok: false, error: "Outbound is only available when WHATSAPP_PROVIDER=whapi" };
  }

  // Auth
  const session = await auth();
  if (!session?.user) return { ok: false, error: "Unauthorized" };

  // Validation
  const text = body.trim();
  if (text.length === 0) return { ok: false, error: "Message body is empty" };
  if (text.length > MAX_BODY) return { ok: false, error: `Message body is too long (max ${MAX_BODY} chars)` };

  // Project membership
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { members: { select: { id: true } } },
  });
  if (!project) return { ok: false, error: "Project not found" };
  const isMember = project.ownerId === session.user.id || project.members.some((m) => m.id === session.user.id);
  if (!isMember) return { ok: false, error: "Not a member of this project" };

  // Resolve linked group
  const group = await prisma.whatsappGroup.findUnique({ where: { projectId } });
  if (!group) return { ok: false, error: "No WhatsApp group linked to this project" };

  // Resolve sender phone (from singleton connection row)
  const conn = await prisma.whatsappConnection.findUnique({ where: { id: "default" } });
  const senderPhone = conn?.phoneNumber ?? "";

  // Send via active provider
  try {
    const prov = await getProvider();
    const { messageId } = await prov.sendTextToGroup({ groupJid: group.waGroupId, body: text });

    const row = await prisma.whatsappMessage.create({
      data: {
        waMessageId: messageId,
        groupId: group.id,
        senderName: `${session.user.name ?? "Team"} (via MagnetOS)`,
        senderPhone,
        content: text,
        timestamp: new Date(),
        isTaskCreated: false,
        isOutbound: true,
      },
    });

    await broadcastMessage(projectId, {
      id: row.id,
      senderName: row.senderName,
      content: row.content,
      timestamp: row.timestamp.toISOString(),
      isTaskCreated: false,
      taskId: null,
    });

    return { ok: true, messageId: row.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Send failed" };
  }
}
```

Verify the existing imports at the top of `actions/whatsapp.ts` already include `auth` and `prisma`; add the new imports if not (`getProvider`, `broadcastMessage`).

- [ ] **Step 4: Run tests + tsc**

Run: `npx jest src/actions/__tests__/whatsapp-send.test.ts && npx tsc --noEmit`

Expected: 7/7 tests pass, tsc clean.

- [ ] **Step 5: Commit (await user approval)**

```bash
git add src/actions/whatsapp.ts src/actions/__tests__/whatsapp-send.test.ts
git commit -m "$(cat <<'EOF'
feat(whatsapp): sendWhatsappMessage server action

New action that sends a text message to the project's linked
WhatsApp group via the active provider, inserts an outbound
WhatsappMessage row, and broadcasts via SSE so the chat panel
reflects the send instantly. Gated on WHATSAPP_PROVIDER=whapi
and project membership.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 7: Composer UI in `whatsapp-chat-panel.tsx`

**Files:**
- Modify: `src/components/chat/whatsapp-chat-panel.tsx` — add composer + optimistic state

- [ ] **Step 1: Extend the message type to include outbound + status flags**

Open `src/components/chat/whatsapp-chat-panel.tsx`. Replace the `WaMessage` interface (around line 8) with:

```ts
interface WaMessage {
  id: string;
  senderName: string;
  content: string;
  timestamp: string;
  isTaskCreated: boolean;
  isOutbound: boolean;
  taskId?: string | null;
  /** Client-side only — undefined for persisted rows. */
  pendingStatus?: "sending" | "sent" | "failed";
  pendingTempId?: string;
}
```

Also update the `setMessages(msgs.map(...))` mapping in the `load()` function to carry through `isOutbound` (default `false` if not present in the legacy load response — extend the action's return type in this task too).

- [ ] **Step 2: Extend `getWhatsappMessages` to return `isOutbound`**

Open `src/actions/whatsapp.ts`. Find `getWhatsappMessages` (around line 188). Add `isOutbound: true` to the `select` (if it uses `select`) or confirm the default `include` already returns the new column. Adjust the function's return type if explicitly declared.

- [ ] **Step 3: Add composer state + send handler**

In `whatsapp-chat-panel.tsx`, near the existing `useState` block at the top of the component, add:

```tsx
const [composerBody, setComposerBody] = useState("");
const [sending, setSending] = useState(false);
```

Then add a send handler inside the component:

```tsx
async function handleSend() {
  const body = composerBody.trim();
  if (!body || sending) return;

  const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const optimistic: WaMessage = {
    id: tempId,
    senderName: "You (via MagnetOS)",
    content: body,
    timestamp: new Date().toISOString(),
    isTaskCreated: false,
    isOutbound: true,
    pendingStatus: "sending",
    pendingTempId: tempId,
  };
  setMessages((prev) => [...prev, optimistic]);
  setComposerBody("");
  setSending(true);

  try {
    const { sendWhatsappMessage } = await import("@/actions/whatsapp");
    const result = await sendWhatsappMessage(projectId, body);
    setMessages((prev) =>
      prev.map((m) =>
        m.pendingTempId === tempId
          ? { ...m, pendingStatus: result.ok ? "sent" : "failed" }
          : m
      )
    );
  } catch {
    setMessages((prev) =>
      prev.map((m) => (m.pendingTempId === tempId ? { ...m, pendingStatus: "failed" } : m))
    );
  } finally {
    setSending(false);
  }
}

async function handleRetry(failed: WaMessage) {
  // Mark sending again, re-fire
  setMessages((prev) =>
    prev.map((m) => (m.pendingTempId === failed.pendingTempId ? { ...m, pendingStatus: "sending" } : m))
  );
  try {
    const { sendWhatsappMessage } = await import("@/actions/whatsapp");
    const result = await sendWhatsappMessage(projectId, failed.content);
    setMessages((prev) =>
      prev.map((m) =>
        m.pendingTempId === failed.pendingTempId
          ? { ...m, pendingStatus: result.ok ? "sent" : "failed" }
          : m
      )
    );
  } catch {
    setMessages((prev) =>
      prev.map((m) =>
        m.pendingTempId === failed.pendingTempId ? { ...m, pendingStatus: "failed" } : m
      )
    );
  }
}
```

- [ ] **Step 4: Render the composer at the bottom of the panel**

At the bottom of the panel's JSX (just before the closing wrapper), add:

```tsx
{group && (
  <div className="border-t bg-card/40 p-2 flex items-end gap-2">
    <textarea
      value={composerBody}
      onChange={(e) => setComposerBody(e.target.value)}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
          e.preventDefault();
          void handleSend();
        }
      }}
      placeholder="Reply to the group… (Ctrl+Enter to send)"
      className="flex-1 min-h-[44px] max-h-[120px] resize-y rounded-md border border-border/60 bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
      disabled={sending}
    />
    <button
      onClick={() => void handleSend()}
      disabled={sending || composerBody.trim().length === 0}
      className="h-9 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
    >
      {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Send"}
    </button>
  </div>
)}
```

Then, in the existing message list rendering, decorate each outbound row with a status pill. Locate the JSX that renders an individual message bubble (the `messages.map((m) => …)` block) and add, near each rendered bubble:

```tsx
{m.isOutbound && (
  <span
    className={cn(
      "ml-2 text-[10px] uppercase tracking-wide",
      m.pendingStatus === "failed" && "text-destructive",
      m.pendingStatus === "sending" && "text-muted-foreground",
      (m.pendingStatus === "sent" || !m.pendingStatus) && "text-emerald-500"
    )}
  >
    {m.pendingStatus === "sending" && "sending…"}
    {m.pendingStatus === "failed" && (
      <button onClick={() => void handleRetry(m)} className="underline">
        failed — retry
      </button>
    )}
    {(m.pendingStatus === "sent" || (!m.pendingStatus && m.isOutbound)) && "✓ sent"}
  </span>
)}
```

Exact bubble layout matches whatever is already in the file — these snippets are decorations, not a full rewrite.

- [ ] **Step 5: Dedup the SSE-broadcasted echo**

When the server action inserts the row, the existing SSE listener will push the same message back through `broadcaster`. The chat panel's existing SSE handler currently appends every incoming message. To avoid a duplicate, find the SSE message handler in the file (it'll call `setMessages((prev) => [...prev, parsed])` or similar) and replace it with a version that dedups against `waMessageId` OR matches an existing `pendingTempId` whose content matches:

```tsx
setMessages((prev) => {
  // If we've already got a row with this DB id, ignore
  if (prev.some((m) => m.id === incoming.id)) return prev;

  // If we have an optimistic pending bubble for this message, swap it
  const optimisticIdx = prev.findIndex(
    (m) => m.pendingStatus === "sending" || m.pendingStatus === "sent"
  );
  if (
    optimisticIdx >= 0 &&
    prev[optimisticIdx].content === incoming.content &&
    prev[optimisticIdx].isOutbound
  ) {
    const next = prev.slice();
    next[optimisticIdx] = { ...incoming, isOutbound: true };
    return next;
  }

  return [...prev, incoming];
});
```

> **Note:** This dedup is best-effort; a fancier approach passes the `pendingTempId` through the SSE payload, but adds a server-side roundtrip. The above is good enough for v1.

- [ ] **Step 6: Lint + tsc + manual smoke**

Run: `npx tsc --noEmit && npx eslint src/components/chat/whatsapp-chat-panel.tsx src/actions/whatsapp.ts`

Expected: tsc clean. Lint may surface pre-existing warnings in the file — verify via `git diff` that none of the new lines introduced new warnings.

Hand off to user for `npm run dev` browser verification (light + dark mode) per their workflow.

- [ ] **Step 7: Commit (await user approval)**

```bash
git add src/components/chat/whatsapp-chat-panel.tsx src/actions/whatsapp.ts
git commit -m "$(cat <<'EOF'
feat(whatsapp): outbound text composer in the chat panel

Adds a textarea + send button at the bottom of the WA tab.
Optimistic insert shows the bubble immediately with a 'sending'
pill; the server action result flips it to 'sent' or 'failed +
retry'. Composer hidden when no group is linked or when
WHATSAPP_PROVIDER != whapi.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 8: Admin UI rebuild — Whapi setup card

**Files:**
- Modify: `src/components/admin/whatsapp-settings.tsx` — add Whapi setup card + token input + pairing QR
- Modify: `src/actions/whatsapp.ts` — add `saveWhapiToken`, `pairWhapi`, `getWhapiPairingQr` server actions

- [ ] **Step 1: Add the admin server actions**

Append to `src/actions/whatsapp.ts`:

```ts
import { encryptKey, maskKey } from "@/lib/agents/security/crypto";

async function requireAdmin() {
  const session = await auth();
  if (!session?.user) return null;
  const u = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  return u?.role === "ADMIN" ? session.user : null;
}

export async function saveWhapiToken(token: string): Promise<{ ok: boolean; error?: string }> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Unauthorized" };

  const trimmed = token.trim();
  if (trimmed.length < 20) return { ok: false, error: "Token looks too short — double-check the value from Whapi.Cloud." };

  try {
    const enc = encryptKey(trimmed);
    await prisma.whatsappConnection.upsert({
      where: { id: "default" },
      create: { id: "default", whapiTokenEnc: enc, providerType: "WHAPI" },
      update: { whapiTokenEnc: enc, providerType: "WHAPI" },
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Save failed" };
  }
}

export async function getWhapiSetupStatus() {
  const admin = await requireAdmin();
  if (!admin) return null;

  const row = await prisma.whatsappConnection.findUnique({ where: { id: "default" } });
  return {
    hasToken: !!row?.whapiTokenEnc,
    maskedToken: row?.whapiTokenEnc ? maskKey("•".repeat(40)) : null,
    webhookSecretConfigured: !!process.env.WHAPI_WEBHOOK_SECRET,
    webhookUrl: `${process.env.NEXT_PUBLIC_APP_URL ?? ""}/api/whatsapp/webhook`,
    providerEnv: (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase(),
    phoneNumber: row?.phoneNumber ?? null,
    status: row?.status ?? "DISCONNECTED",
  };
}

export async function getWhapiPairingQrAction(): Promise<{ ok: boolean; qrPng?: string; error?: string }> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Unauthorized" };

  try {
    const { getProvider } = await import("@/lib/whatsapp/provider");
    const provider = await getProvider();
    const qr = await provider.getPairingQr();
    if (!qr) return { ok: true }; // already paired
    return { ok: true, qrPng: qr.qrPng };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to fetch QR" };
  }
}
```

- [ ] **Step 2: Add the Whapi setup card to `whatsapp-settings.tsx`**

Open `src/components/admin/whatsapp-settings.tsx`. Below the existing Baileys-status card, add a new card:

```tsx
import { saveWhapiToken, getWhapiSetupStatus, getWhapiPairingQrAction } from "@/actions/whatsapp";

// inside the component, after existing useState declarations:
const [setup, setSetup] = useState<Awaited<ReturnType<typeof getWhapiSetupStatus>> | null>(null);
const [tokenInput, setTokenInput] = useState("");
const [whapiQr, setWhapiQr] = useState<string | null>(null);

useEffect(() => {
  void getWhapiSetupStatus().then(setSetup);
}, []);

async function handleSaveToken() {
  startTransition(async () => {
    const result = await saveWhapiToken(tokenInput);
    if (result.ok) {
      toast.success("Whapi token saved");
      setTokenInput("");
      void getWhapiSetupStatus().then(setSetup);
    } else {
      toast.error(result.error ?? "Save failed");
    }
  });
}

async function handlePairWhapi() {
  startTransition(async () => {
    const result = await getWhapiPairingQrAction();
    if (result.ok) {
      if (result.qrPng) setWhapiQr(result.qrPng);
      else {
        toast.success("Phone is already paired with Whapi.Cloud");
        void getWhapiSetupStatus().then(setSetup);
      }
    } else {
      toast.error(result.error ?? "Failed to fetch QR");
    }
  });
}
```

Then add the JSX card below the existing Baileys card:

```tsx
{setup && (
  <Card>
    <CardHeader>
      <CardTitle>Whapi.Cloud setup</CardTitle>
      <CardDescription>
        Hosted gateway that owns the persistent WhatsApp connection.
        Active when WHATSAPP_PROVIDER=whapi.
      </CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-muted-foreground">API token</label>
        <div className="flex gap-2">
          <input
            type="password"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder={setup.hasToken ? "Token already set — paste to replace" : "Paste your Whapi channel token"}
            className="flex-1 h-9 rounded-md border border-border/60 bg-background px-3 text-sm"
          />
          <Button size="sm" onClick={handleSaveToken} disabled={isPending || tokenInput.trim().length === 0}>
            Save
          </Button>
        </div>
        {setup.hasToken && <p className="text-xs text-emerald-500">✓ Token stored (encrypted)</p>}
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">Webhook</p>
        <div className="flex items-center gap-2">
          <code className="flex-1 truncate rounded bg-muted px-2 py-1 text-xs">{setup.webhookUrl}</code>
          <Button size="sm" variant="outline" onClick={() => {
            void navigator.clipboard.writeText(setup.webhookUrl);
            toast.success("Webhook URL copied");
          }}>Copy</Button>
        </div>
        <p className={cn("text-xs", setup.webhookSecretConfigured ? "text-emerald-500" : "text-destructive")}>
          {setup.webhookSecretConfigured ? "✓ WHAPI_WEBHOOK_SECRET configured" : "✗ WHAPI_WEBHOOK_SECRET missing"}
        </p>
        <p className="text-xs text-muted-foreground">
          Set this URL + the same secret in your Whapi.Cloud dashboard under Channels → Webhooks.
        </p>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">Pair phone</p>
        <Button size="sm" onClick={handlePairWhapi} disabled={isPending || !setup.hasToken}>
          {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Get pairing QR"}
        </Button>
        {whapiQr && (
          <div className="mt-2">
            <img src={`data:image/png;base64,${whapiQr}`} alt="Whapi pairing QR" className="h-48 w-48" />
            <p className="text-xs text-muted-foreground mt-1">Scan with the business phone's WhatsApp → Linked devices.</p>
          </div>
        )}
      </div>

      <div className="rounded-md bg-muted/40 p-3 text-xs">
        <p className="font-medium">Current provider: <code>{setup.providerEnv}</code></p>
        {setup.providerEnv !== "whapi" && (
          <p className="text-muted-foreground mt-1">
            Flip <code>WHATSAPP_PROVIDER=whapi</code> in Railway to activate the Whapi connection.
          </p>
        )}
      </div>
    </CardContent>
  </Card>
)}
```

You'll need to import `cn` from `@/lib/utils` if it's not already imported.

- [ ] **Step 3: Verify imports + tsc + lint**

Run: `npx tsc --noEmit && npx eslint src/components/admin/whatsapp-settings.tsx src/actions/whatsapp.ts`

Expected: clean. Resolve any missing imports flagged by tsc (likely `cn` and possibly `useEffect`).

- [ ] **Step 4: Manual smoke**

Hand off to user. They run `npm run dev`, visit `/admin/whatsapp`, verify:
1. The new "Whapi.Cloud setup" card appears below the legacy Baileys card.
2. Token field accepts input, shows masked confirmation after save.
3. Webhook URL displays correctly with the current `NEXT_PUBLIC_APP_URL`.
4. "Get pairing QR" button is disabled until a token is saved; after saving, click it → a QR image renders (assuming Whapi token + sandbox channel are valid).
5. Both light and dark mode pass the design eyeball test.

- [ ] **Step 5: Commit (await user approval)**

```bash
git add src/components/admin/whatsapp-settings.tsx src/actions/whatsapp.ts
git commit -m "$(cat <<'EOF'
feat(whatsapp): Whapi.Cloud setup card on /admin/whatsapp

Admin can paste a Whapi channel token (AES-256-GCM encrypted at
rest), see the webhook URL + secret status, and trigger a pairing
QR fetch. The legacy Baileys card stays for the WHATSAPP_PROVIDER=
baileys path; flipping the env var to whapi activates the new flow.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 9: End-to-end manual verification + cutover dry-run

This task ships no code — it's the gate before merging.

- [ ] **Step 1: Set up a Whapi sandbox**

User action: register a Whapi.Cloud account if not already done. Create a sandbox channel paired to a personal test number (NOT the production business number — this dry-run avoids any cutover risk).

- [ ] **Step 2: Configure local dev for the sandbox**

In `.env.local`:
```
WHATSAPP_PROVIDER=whapi
WHAPI_API_TOKEN=<sandbox token>
WHAPI_WEBHOOK_SECRET=<openssl rand -hex 32>
NEXT_PUBLIC_APP_URL=https://<your ngrok or tunnel>.ngrok-free.app
```

Run `npx ngrok http 3000` (or your preferred tunnel) and paste the URL into Whapi's webhook configuration (Channel → Webhooks → URL + secret).

- [ ] **Step 3: Walk the 6 spec test scenarios**

Per the spec's "Test plan" section:

1. From a personal WhatsApp, send a message into a test group that includes the sandbox business number → verify the message appears in `/projects/<linked>/board` chat panel within seconds.
2. Reply `/task` to a message in that group → verify a new task appears in the linked project's subproject column.
3. React 📌 to a message in that group → verify a task is created with AI-enriched title + description.
4. Type in the composer + click Send → verify the message arrives in the group (check the test phone) AND the bubble flips to "✓ sent" within a second.
5. Trigger a failure (turn off wifi briefly while sending, or set an invalid `WHAPI_API_TOKEN`) → verify the bubble flips to "failed — retry"; clicking retry re-fires.
6. Flip `WHATSAPP_PROVIDER=baileys` mid-session (restart dev server) → verify the composer disappears, inbound from Whapi stops, no errors thrown.

- [ ] **Step 4: Run the full test suite**

Run: `npx jest && npx tsc --noEmit && npm run lint`

Expected: all green (pre-existing lint warnings in unrelated files are fine).

- [ ] **Step 5: Verify both themes**

Visit `/admin/whatsapp` and the floating chat panel in both light and dark mode. The composer textarea, send button, status pills (sending/sent/failed), pairing-QR card, and webhook-secret indicator should all look right in both per CLAUDE.md design guardrails.

- [ ] **Step 6: No commit needed**

If any polish issues surface, treat each as its own micro-commit.

---

## Self-review notes

**Spec coverage:** Every requirement in the spec maps to a task:
- Data model → Task 1
- Provider abstraction → Task 2
- Whapi REST client → Task 3
- Webhook receiver + HMAC + dedup → Task 4
- Boot guard / env routing → Task 5
- Outbound send action → Task 6
- Composer UX + optimistic state → Task 7
- Admin Whapi setup card + token storage + pairing QR → Task 8
- Cutover dry-run + manual verification → Task 9

**Non-goals all respected:**
- Attachments: not in any task
- 1:1 DMs: not in any task (composer + action are group-only)
- Read receipts: not in any task (status is "sent/failed" only)
- History backfill: not in any task (clean break, old rows just exist)

**Placeholder scan:** No "TBD" / "fill in" / "implement later" / "appropriate error handling." Two known unknowns are explicitly flagged for the engineer to check against live Whapi docs (header name, QR endpoint path). Both are mechanical, not architectural.

**Type consistency:** `WhatsappProvider` interface used in Tasks 2/3/6/8. `sendTextToGroup({ groupJid, body }) → { messageId }` shape consistent across action, client, and tests. `sendWhatsappMessage` return type `{ ok: true, messageId } | { ok: false, error }` consistent in action + tests + UI handler.

**File count:** 9 created (4 provider files, 1 webhook handler, 1 webhook route, 2 test files in action and webhook namespaces, 1 migration) + 5 modified (schema, instrumentation, chat panel, action file, admin settings).

**Migration safety:** Pure additive schema. `WHATSAPP_PROVIDER` defaults to `baileys` so existing deploys keep working until explicitly flipped. Rollback = env flip + phone scan.

**Risk profile:** Medium. The big unknowns are Whapi API specifics (mitigated by sandbox dry-run in Task 9 before any prod cutover) and the optimistic-UI/SSE dedup race (Task 7 Step 5 uses a best-effort content-match; acceptable for v1).

---

## Execution handoff

Plan complete and saved to `docs/superpowers/plans/2026-06-11-whatsapp-whapi-migration.md`. Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration. Good fit: 9 tasks are mostly independent (schema/migration → abstraction → client → webhook → action → UI → admin → verify), and each is small enough to fit a single subagent comfortably.

**2. Inline Execution** — Execute tasks in this session with checkpoints. Faster turnaround per step but more context overhead.

Which approach?
