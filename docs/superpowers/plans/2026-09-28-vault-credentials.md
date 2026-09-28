# Vault Credentials Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every client + agency login lives in the self-hosted Vaultwarden on `srv1176248`, organized per client; MagnetOS saves, reveals (audited, rate-limited) and migrates them but never stores a password.

**Architecture:** A new `vault-bridge` service on `srv1176248` fronts three localhost `bw serve` processes (Writer / Client Reader / Agency Reader accounts) behind two bearer tokens. MagnetOS talks only to the bridge (`src/lib/vault/*`): credential rows in `ProjectOverview.sectionData` get a `vaultItemId` and an empty `password`, every response redacts passwords, and reveals go through server actions with an audit row. New clients get their `Clients/<Business>` collection via a BullMQ job at creation.

**Tech Stack:** MagnetOS — Next.js 16 / React 19 / TS strict, Prisma 7 (shared VPS Postgres), BullMQ, Jest. Bridge — Node 22, Fastify 5, `@bitwarden/cli` (`bw serve`), Vitest, Docker. Spec: `docs/superpowers/specs/2026-09-28-vault-credentials-design.md`.

## Global Constraints

- **Migrations additive only** (shared VPS DB = dev + prod): `npx prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script > prisma/migrations/<ts>_vault/migration.sql` → `npx prisma migrate deploy` → `npx prisma generate`. Never `migrate reset` / `migrate dev`.
- **Credential sections** (the only places passwords live): `allLogins`, `socialMediaAudit`, `social`, `web20` in `ProjectOverview.sectionData`. A vaulted row has `password: ""` and `vaultItemId: "<id>"`.
- **No response ever contains a password** except the two reveal actions. Redacted rows carry `passwordSet: "1"` when a secret exists (vaulted or legacy).
- **Collections:** `Clients/<Business Name>` (auto-created), `Agency/Company`, `Agency/Tools` (pre-created by an admin), `Agency/Restricted` (never touched by MagnetOS or the bridge).
- **Reveal tiers:** client rows → team (ADMIN/MANAGER/MEMBER) any client, CLIENT only their own project's client; `Agency/Tools` → team; `Agency/Company` → ADMIN/MANAGER. **20 reveals / hour / user.** Every reveal writes a `VaultAudit` row first.
- **Agency items are create-only** from MagnetOS. Client items are create + update. **Nothing deletes vault items.**
- **Vault not configured** (`VAULT_BRIDGE_URL` / token unset): writes keep today's plaintext behavior; reveal reads the legacy value; collection jobs no-op; UI shows a "Vault not configured" note. Responses are still redacted.
- **Bridge:** binds `bw serve` to `127.0.0.1` only; bearer compare is constant-time; never logs bodies; client token and agency token are different secrets.
- **Never commit unless the user asks.** Trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push without approval.
- **Verify after every task:** `npx tsc --noEmit` + the task's tests (`npx jest <file>` in mm-tracker, `npx vitest run <file>` in the bridge). UI tasks: browser check light + dark (user runs `npm run dev`).

## File Structure

**MagnetOS (`mm-tracker`)**

| File | Responsibility |
|---|---|
| `src/lib/vault/redact.ts` | Credential-section list + redaction helpers (pure) |
| `src/lib/vault/config.ts` | Env, `isVaultConfigured`, collection names |
| `src/lib/vault/bridge.ts` | Typed HTTP client for the bridge |
| `src/lib/vault/collections.ts` | `ensureClientVaultCollection`, `clientCollectionName` lookup |
| `src/lib/vault/queue.ts`, `worker.ts` | BullMQ `vault` queue for collection creation |
| `src/lib/vault/audit.ts` | `recordVaultAudit` |
| `src/lib/vault/rows.ts` | `vaultCredentialRows` (save path), `vaultSingleCredential` |
| `src/lib/vault/rate-limit.ts` | Per-user reveal limiter |
| `src/lib/vault/access.ts` | Who may reveal what for a project |
| `src/actions/vault.ts` | Reveal, move-to-vault, Tools → Vault actions |
| `src/components/project/credential-password-cell.tsx` | Password cell with Reveal / copy / vault badge |
| `src/components/tools/vault/*` | Tools → Vault page UI |
| `src/app/(dashboard)/tools/vault/page.tsx` | Page |

**Bridge (`claude-sidecar/vault-bridge/`)**

| File | Responsibility |
|---|---|
| `src/config.ts` | Env parsing |
| `src/bw.ts` | `BwServe` client (one per account) |
| `src/names.ts` | Collection-name rules |
| `src/rate.ts` | Fixed-window limiter |
| `src/server.ts` | Routes |
| `entrypoint.sh`, `Dockerfile`, `docker-compose.yml`, `README.md` | Runtime + runbook |

---

## Part A — MagnetOS

### Task 1: Redact passwords from every outward response (ships alone, today)

Plugs the live leaks without changing the UI (the team's own UI keeps working until Task 10).

**Files:**
- Create: `src/lib/vault/redact.ts`, `src/lib/vault/__tests__/redact.test.ts`
- Modify: `src/app/api/mcp/route.ts` (`get_project_overview`), `src/app/api/ext/projects/[projectId]/social-media-audit/route.ts` (GET), `src/app/api/projects/[projectId]/overview/route.ts` (GET), `src/app/api/projects/[projectId]/overview/credentials/route.ts` (GET), `src/app/api/ext/projects/[projectId]/overview/route.ts` (GET, if it returns `sectionData`)

**Interfaces:**
- Produces: `CREDENTIAL_SECTIONS: ReadonlySet<string>`; `type CredRow = Record<string, string>`; `redactRow(row: Record<string, unknown>): Record<string, unknown>`; `redactSectionData(sd: Record<string, unknown>): Record<string, unknown>`; `redactSectionDataString(s: string | null): string | null`; `redactCredential<T extends { password?: string | null }>(c: T): Omit<T, "password"> & { passwordSet: boolean }`.

- [ ] **Step 1: Failing tests** — `src/lib/vault/__tests__/redact.test.ts`

```ts
import { redactRow, redactSectionData, redactSectionDataString, redactCredential, CREDENTIAL_SECTIONS } from "@/lib/vault/redact";

describe("redact", () => {
  it("knows the credential sections", () => {
    expect([...CREDENTIAL_SECTIONS].sort()).toEqual(["allLogins", "social", "socialMediaAudit", "web20"]);
  });

  it("strips the password and flags that one exists", () => {
    expect(redactRow({ _id: "a", platform: "GoDaddy", password: "hunter2" })).toEqual({ _id: "a", platform: "GoDaddy", password: "", passwordSet: "1" });
    expect(redactRow({ _id: "b", password: "", vaultItemId: "v1" })).toEqual({ _id: "b", password: "", vaultItemId: "v1", passwordSet: "1" });
    expect(redactRow({ _id: "c", password: "" })).toEqual({ _id: "c", password: "", passwordSet: "" });
  });

  it("only touches credential sections and leaves other sections alone", () => {
    const sd = { frontPage: { password: "keep?" }, allLogins: [{ _id: "a", password: "x" }], keywords: [{ password: "y" }] };
    const out = redactSectionData(sd);
    expect(out.frontPage).toEqual({ password: "keep?" });
    expect(out.keywords).toEqual([{ password: "y" }]);
    expect(out.allLogins).toEqual([{ _id: "a", password: "", passwordSet: "1" }]);
  });

  it("round-trips the JSON string form and tolerates bad JSON", () => {
    const s = JSON.stringify({ socialMediaAudit: [{ platform: "FB", password: "p" }] });
    expect(JSON.parse(redactSectionDataString(s)!)).toEqual({ socialMediaAudit: [{ platform: "FB", password: "", passwordSet: "1" }] });
    expect(redactSectionDataString("{oops")).toBe("{}");
    expect(redactSectionDataString(null)).toBeNull();
  });

  it("redacts OverviewCredential rows", () => {
    expect(redactCredential({ id: "c", label: "WP", password: "p" })).toEqual({ id: "c", label: "WP", passwordSet: true });
  });
});
```

- [ ] **Step 2: Run** `npx jest src/lib/vault/__tests__/redact.test.ts` → FAIL (module missing).

- [ ] **Step 3: Implement** `src/lib/vault/redact.ts`

```ts
// Client credentials live as rows inside ProjectOverview.sectionData. Nothing
// outside the two reveal actions may return a password — every read path runs
// its sectionData / credential rows through these helpers.

export const CREDENTIAL_SECTIONS: ReadonlySet<string> = new Set(["allLogins", "socialMediaAudit", "social", "web20"]);

export type CredRow = Record<string, string>;

export function redactRow(row: Record<string, unknown>): Record<string, unknown> {
  const pw = typeof row.password === "string" ? row.password : "";
  const has = pw.trim() !== "" || (typeof row.vaultItemId === "string" && row.vaultItemId !== "");
  return { ...row, password: "", passwordSet: has ? "1" : "" };
}

export function redactSectionData(sd: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...sd };
  for (const key of CREDENTIAL_SECTIONS) {
    const rows = sd[key];
    if (Array.isArray(rows)) out[key] = rows.map((r) => (r && typeof r === "object" ? redactRow(r as Record<string, unknown>) : r));
  }
  return out;
}

export function redactSectionDataString(s: string | null): string | null {
  if (s == null) return null;
  try {
    return JSON.stringify(redactSectionData(JSON.parse(s) as Record<string, unknown>));
  } catch {
    return "{}";
  }
}

export function redactCredential<T extends { password?: string | null }>(c: T): Omit<T, "password"> & { passwordSet: boolean } {
  const { password, ...rest } = c;
  return { ...rest, passwordSet: !!password };
}
```

- [ ] **Step 4: Apply at each leak.**
  - `src/app/api/mcp/route.ts` `get_project_overview`: `return ok({ ...overview, sectionData: redactSectionDataString(overview.sectionData) });` (import `redactSectionDataString`).
  - `social-media-audit/route.ts` GET: replace `const rows: AuditRow[] = rawRows.map(normalizeRow);` with
    ```ts
    const rows = rawRows.map((raw) => {
      const r = normalizeRow(raw);
      return { ...r, password: "", passwordSet: r.password.trim() !== "" || typeof raw.vaultItemId === "string" };
    });
    ```
  - `src/app/api/projects/[projectId]/overview/route.ts` GET: `return NextResponse.json({ success: true, data: overview ? { ...overview, sectionData: redactSectionDataString(overview.sectionData), credentials: overview.credentials?.map(redactCredential) } : overview });` (keep whatever else it selects).
  - `overview/credentials/route.ts` GET: `data: credentials.map(redactCredential)`.
  - `src/app/api/ext/projects/[projectId]/overview/route.ts` GET: open it; if the response includes `sectionData`, wrap with `redactSectionDataString`.
  - Grep to confirm nothing else returns raw `sectionData` over HTTP/MCP: `grep -rn "sectionData" src/app/api` — every hit that returns data must be redacted.

- [ ] **Step 5: Run** the test → PASS; `npx tsc --noEmit` clean; `npx jest src/app` (existing route tests, if any) green.
- [ ] **Step 6: Commit (only if asked)** — `fix(security): never return credential passwords from overview APIs + MCP`

---

### Task 2: Schema + migration

**Files:** Modify `prisma/schema.prisma`; create `prisma/migrations/20260929000000_vault/migration.sql`.

**Interfaces:**
- Produces: models `VaultCollection`, `VaultEntry`, `VaultAudit`; enums `VaultScope`, `VaultAction`; `OverviewCredential.vaultItemId`; relations `ClientAccount.vaultCollection`, `ClientAccount.vaultEntries`.

- [ ] **Step 1: Add to `schema.prisma`** (after `PhotoCandidate`)

```prisma
enum VaultScope {
  CLIENT
  AGENCY_COMPANY
  AGENCY_TOOLS
}

enum VaultAction {
  CREATE
  UPDATE
  REVEAL
  UNLINK
  MOVE
}

// Link between a client and its Vaultwarden collection (by id, so renames in
// Vaultwarden don't break it). Agency collections are fixed names, not rows here.
model VaultCollection {
  id                String        @id @default(cuid())
  clientAccountId   String        @unique
  clientAccount     ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  name              String
  vaultCollectionId String
  createdAt         DateTime      @default(now())
  updatedAt         DateTime      @updatedAt
}

// Logins saved from Tools → Vault (client or agency). Metadata only — never a password.
model VaultEntry {
  id              String         @id @default(cuid())
  scope           VaultScope
  clientAccountId String?
  clientAccount   ClientAccount? @relation(fields: [clientAccountId], references: [id], onDelete: SetNull)
  collectionName  String
  vaultItemId     String
  name            String
  url             String?
  username        String?
  createdById     String
  createdAt       DateTime       @default(now())

  @@index([clientAccountId])
  @@index([scope])
}

// Who did what to which vault item. No secret values, ever.
model VaultAudit {
  id             String      @id @default(cuid())
  action         VaultAction
  vaultItemId    String?
  collectionName String?
  userId         String?
  role           String
  source         String // ui | api | mcp | system
  projectId      String?
  sectionKey     String?
  rowId          String?
  vaultEntryId   String?
  createdAt      DateTime    @default(now())

  @@index([createdAt])
  @@index([userId, action, createdAt])
}
```

Add to `model ClientAccount`: `vaultCollection VaultCollection?` and `vaultEntries VaultEntry[]`. Add to `model OverviewCredential`: `vaultItemId String?`.

- [ ] **Step 2: Generate + inspect + apply**

```bash
mkdir -p prisma/migrations/20260929000000_vault
npx prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script > prisma/migrations/20260929000000_vault/migration.sql
```

The SQL must only `CREATE TYPE` / `CREATE TABLE` / `CREATE INDEX` / `ADD COLUMN` / `ADD CONSTRAINT`. Then `npx prisma migrate deploy && npx prisma generate`.

- [ ] **Step 3: Verify** `npx tsc --noEmit` clean.
- [ ] **Step 4: Commit (only if asked)** — `feat(vault): schema for collections, entries, audit`

---

### Task 3: Config + bridge client

**Files:** Create `src/lib/vault/config.ts`, `src/lib/vault/bridge.ts`, `src/lib/vault/__tests__/bridge.test.ts`.

**Interfaces:**
- Produces (`config.ts`): `isVaultConfigured(): boolean`; `isAgencyVaultConfigured(): boolean`; `vaultWebUrl(itemId?: string): string | null`; `clientCollectionName(businessName: string): string`; `AGENCY_COLLECTION: { AGENCY_COMPANY: "Agency/Company"; AGENCY_TOOLS: "Agency/Tools" }`.
- Produces (`bridge.ts`): `class VaultBridgeError extends Error { status: number; code?: string }`; `type LoginInput = { collectionName: string; name: string; url?: string | null; username?: string | null; password?: string | null; notes?: string | null }`; `ensureCollection(name: string): Promise<{ id: string; name: string; created: boolean }>`; `createLogin(input: LoginInput & { password: string }, onDuplicate: "error" | "return"): Promise<{ itemId: string; collectionId: string; duplicate: boolean }>`; `updateLogin(itemId: string, input: Partial<LoginInput> & { collectionName: string }): Promise<void>`; `revealClientPassword(itemId: string, collectionName: string): Promise<string>`; `type AgencyItem = { id: string; name: string; url: string | null; username: string | null; collection: "Agency/Company" | "Agency/Tools"; revisionDate: string }`; `listAgencyItems(): Promise<AgencyItem[]>`; `revealAgencyPassword(itemId: string): Promise<{ password: string; collection: "Agency/Company" | "Agency/Tools" }>`.

- [ ] **Step 1: Failing tests**

```ts
import { clientCollectionName, vaultWebUrl, isVaultConfigured } from "@/lib/vault/config";
import { createLogin, revealClientPassword, listAgencyItems, VaultBridgeError } from "@/lib/vault/bridge";

const env = process.env;
beforeEach(() => {
  process.env = { ...env, VAULT_BRIDGE_URL: "https://bridge.test", VAULT_BRIDGE_TOKEN: "ct", VAULT_BRIDGE_AGENCY_TOKEN: "at", VAULTWARDEN_WEB_URL: "https://vw.test" };
});
afterEach(() => { process.env = env; jest.restoreAllMocks(); });

it("names client collections safely", () => {
  expect(clientCollectionName("  Rise Up / Garage\tDoors ")).toBe("Clients/Rise Up - Garage Doors");
});

it("builds web vault links", () => {
  expect(vaultWebUrl("abc")).toBe("https://vw.test/#/vault?itemId=abc");
  delete process.env.VAULTWARDEN_WEB_URL;
  expect(vaultWebUrl("abc")).toBeNull();
});

it("is configured only with url + client token", () => {
  expect(isVaultConfigured()).toBe(true);
  delete process.env.VAULT_BRIDGE_TOKEN;
  expect(isVaultConfigured()).toBe(false);
});

it("posts logins with the client token", async () => {
  const f = jest.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({ itemId: "i1", collectionId: "c1", duplicate: false }), { status: 200 }));
  const out = await createLogin({ collectionName: "Clients/X", name: "GoDaddy", password: "p" }, "return");
  expect(out.itemId).toBe("i1");
  const [url, init] = f.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("https://bridge.test/logins");
  expect((init.headers as Record<string, string>).Authorization).toBe("Bearer ct");
  expect(JSON.parse(init.body as string)).toEqual({ collectionName: "Clients/X", name: "GoDaddy", password: "p", onDuplicate: "return" });
});

it("uses the agency token for agency routes and never caches reveals", async () => {
  const f = jest.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }));
  await listAgencyItems();
  expect((f.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe("Bearer at");
});

it("maps bridge errors", async () => {
  jest.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "not in collection", code: "FORBIDDEN" }), { status: 403 }));
  await expect(revealClientPassword("i", "Clients/X")).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  await expect(revealClientPassword("i", "Clients/X")).rejects.toBeInstanceOf(VaultBridgeError);
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** `src/lib/vault/config.ts`

```ts
export const AGENCY_COLLECTION = { AGENCY_COMPANY: "Agency/Company", AGENCY_TOOLS: "Agency/Tools" } as const;

export function isVaultConfigured(): boolean {
  return !!(process.env.VAULT_BRIDGE_URL && process.env.VAULT_BRIDGE_TOKEN);
}

export function isAgencyVaultConfigured(): boolean {
  return !!(process.env.VAULT_BRIDGE_URL && process.env.VAULT_BRIDGE_AGENCY_TOKEN);
}

export function vaultWebUrl(itemId?: string): string | null {
  const base = process.env.VAULTWARDEN_WEB_URL?.replace(/\/+$/, "");
  if (!base) return null;
  return itemId ? `${base}/#/vault?itemId=${encodeURIComponent(itemId)}` : base;
}

/** "Clients/<name>" — slashes would create nesting, control chars break the CLI. */
export function clientCollectionName(businessName: string): string {
  const clean = businessName.replace(/[\u0000-\u001f]/g, " ").replace(/\//g, " - ").replace(/\s+/g, " ").trim();
  return `Clients/${clean || "Unnamed client"}`;
}
```

`src/lib/vault/bridge.ts`

```ts
// Typed client for the vault-bridge on srv1176248. Two tokens: the client token
// (collections, client logins, client reveal) and the agency token (agency list +
// reveal). Responses are never cached.

export class VaultBridgeError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

export type LoginInput = {
  collectionName: string;
  name: string;
  url?: string | null;
  username?: string | null;
  password?: string | null;
  notes?: string | null;
};

export type AgencyItem = {
  id: string;
  name: string;
  url: string | null;
  username: string | null;
  collection: "Agency/Company" | "Agency/Tools";
  revisionDate: string;
};

async function call<T>(path: string, init: { method?: string; body?: unknown; agency?: boolean } = {}): Promise<T> {
  const base = process.env.VAULT_BRIDGE_URL?.replace(/\/+$/, "");
  const token = init.agency ? process.env.VAULT_BRIDGE_AGENCY_TOKEN : process.env.VAULT_BRIDGE_TOKEN;
  if (!base || !token) throw new VaultBridgeError("Vault is not configured", 503, "NOT_CONFIGURED");
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new VaultBridgeError(String(j.error ?? `Vault bridge ${res.status}`), res.status, j.code as string | undefined);
  return j as T;
}

export const ensureCollection = (name: string) =>
  call<{ id: string; name: string; created: boolean }>("/collections/ensure", { body: { name } });

export const createLogin = (input: LoginInput & { password: string }, onDuplicate: "error" | "return") =>
  call<{ itemId: string; collectionId: string; duplicate: boolean }>("/logins", { body: { ...input, onDuplicate } });

export async function updateLogin(itemId: string, input: Partial<LoginInput> & { collectionName: string }): Promise<void> {
  await call(`/logins/${encodeURIComponent(itemId)}`, { method: "PUT", body: input });
}

export async function revealClientPassword(itemId: string, collectionName: string): Promise<string> {
  return (await call<{ password: string }>("/reveal", { body: { itemId, collectionName } })).password;
}

export async function listAgencyItems(): Promise<AgencyItem[]> {
  return (await call<{ items: AgencyItem[] }>("/agency/items", { agency: true })).items;
}

export const revealAgencyPassword = (itemId: string) =>
  call<{ password: string; collection: AgencyItem["collection"] }>("/agency/reveal", { body: { itemId }, agency: true });
```

- [ ] **Step 4: Run** → PASS (the name test expects `"Clients/Rise Up - Garage Doors"`: the tab becomes a space and collapses). `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(vault): config + bridge client`

---

### Task 4: Client collections at creation (queue + 5 call sites)

**Files:** Create `src/lib/vault/collections.ts`, `src/lib/vault/queue.ts`, `src/lib/vault/worker.ts`, `src/lib/vault/__tests__/collections.test.ts`. Modify `src/actions/clients.ts:195`, `src/lib/onboarding/services.ts:151`, `src/lib/clients/upsert.ts:168`, `src/lib/clients/reconcile.ts:178` + `:226`, `src/instrumentation.ts` (boot worker next to provisioning).

**Interfaces:**
- Consumes: `ensureCollection` (Task 3), `clientCollectionName`, `isVaultConfigured`.
- Produces: `ensureClientVaultCollection(clientAccountId: string): Promise<{ name: string; vaultCollectionId: string } | null>`; `enqueueVaultCollection(clientAccountId: string): Promise<void>`; `startVaultWorker(): Worker`.

- [ ] **Step 1: Failing tests** — `collections.test.ts`

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    vaultCollection: { findUnique: jest.fn(), upsert: jest.fn(async ({ create }) => create) },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/vault/bridge", () => ({ ensureCollection: jest.fn() }));

import prisma from "@/lib/prisma";
import { ensureCollection } from "@/lib/vault/bridge";
import { ensureClientVaultCollection } from "@/lib/vault/collections";

const db = prisma as unknown as { vaultCollection: { findUnique: jest.Mock; upsert: jest.Mock }; clientAccount: { findUnique: jest.Mock } };
const env = process.env;
beforeEach(() => { jest.clearAllMocks(); process.env = { ...env, VAULT_BRIDGE_URL: "https://b", VAULT_BRIDGE_TOKEN: "t" }; });
afterEach(() => { process.env = env; });

it("returns the existing link without calling the bridge", async () => {
  db.vaultCollection.findUnique.mockResolvedValue({ name: "Clients/X", vaultCollectionId: "c1" });
  expect(await ensureClientVaultCollection("cla")).toEqual({ name: "Clients/X", vaultCollectionId: "c1" });
  expect(ensureCollection).not.toHaveBeenCalled();
});

it("creates + links the collection by id", async () => {
  db.vaultCollection.findUnique.mockResolvedValue(null);
  db.clientAccount.findUnique.mockResolvedValue({ businessName: "Rise Up" });
  (ensureCollection as jest.Mock).mockResolvedValue({ id: "c9", name: "Clients/Rise Up", created: true });
  expect(await ensureClientVaultCollection("cla")).toEqual({ name: "Clients/Rise Up", vaultCollectionId: "c9" });
  expect(ensureCollection).toHaveBeenCalledWith("Clients/Rise Up");
});

it("no-ops when the vault isn't configured", async () => {
  delete process.env.VAULT_BRIDGE_URL;
  expect(await ensureClientVaultCollection("cla")).toBeNull();
  expect(db.vaultCollection.findUnique).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement**

`src/lib/vault/collections.ts`

```ts
import prisma from "@/lib/prisma";
import { ensureCollection } from "@/lib/vault/bridge";
import { clientCollectionName, isVaultConfigured } from "@/lib/vault/config";

/** The client's vault collection, created on first need. null when the vault isn't configured. */
export async function ensureClientVaultCollection(
  clientAccountId: string
): Promise<{ name: string; vaultCollectionId: string } | null> {
  if (!isVaultConfigured()) return null;
  const existing = await prisma.vaultCollection.findUnique({
    where: { clientAccountId },
    select: { name: true, vaultCollectionId: true },
  });
  if (existing) return existing;
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { businessName: true } });
  if (!client) throw new Error(`Client ${clientAccountId} not found`);
  const col = await ensureCollection(clientCollectionName(client.businessName));
  const row = await prisma.vaultCollection.upsert({
    where: { clientAccountId },
    create: { clientAccountId, name: col.name, vaultCollectionId: col.id },
    update: { name: col.name, vaultCollectionId: col.id },
  });
  return { name: row.name, vaultCollectionId: row.vaultCollectionId };
}
```

`src/lib/vault/queue.ts`

```ts
import { Queue } from "bullmq";
import { getRedisConnection } from "@/lib/agents/queue";
import { isVaultConfigured } from "@/lib/vault/config";
import { ensureClientVaultCollection } from "@/lib/vault/collections";

export type VaultCollectionJob = { clientAccountId: string };

export const vaultQueue = new Queue<VaultCollectionJob>("vault", {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: true },
});

/** Best-effort: never throws, never blocks client creation. Inline fallback when Redis is down. */
export async function enqueueVaultCollection(clientAccountId: string): Promise<void> {
  if (!isVaultConfigured()) return;
  try {
    await vaultQueue.add("collection", { clientAccountId }, { jobId: `vault-collection:${clientAccountId}` });
  } catch {
    void ensureClientVaultCollection(clientAccountId).catch((err) =>
      console.error("[vault] inline collection create failed:", clientAccountId, (err as Error).message)
    );
  }
}
```

`src/lib/vault/worker.ts`

```ts
import { Worker } from "bullmq";
import { getRedisConnection } from "@/lib/agents/queue";
import { ensureClientVaultCollection } from "@/lib/vault/collections";
import type { VaultCollectionJob } from "@/lib/vault/queue";

export function startVaultWorker() {
  const worker = new Worker<VaultCollectionJob>(
    "vault",
    async (job) => {
      const col = await ensureClientVaultCollection(job.data.clientAccountId);
      console.log("[vault] collection ready", job.data.clientAccountId, col?.name ?? "(not configured)");
    },
    { connection: getRedisConnection(), concurrency: 1 }
  );
  worker.on("failed", (job, err) => console.error("[vault] collection job failed:", job?.data?.clientAccountId ?? "?", err.message));
  return worker;
}
```

`src/instrumentation.ts`: right after the provisioning worker `try { … } catch { … }` block, add the same shape for `startVaultWorker` with log prefix `[vault]` (copy the provisioning block, swap the import path to `@/lib/vault/worker` and names).

Call sites — add `import { enqueueVaultCollection } from "@/lib/vault/queue";` and, immediately after each `clientAccount.create`:
- `src/actions/clients.ts`: `void enqueueVaultCollection(created.id);`
- `src/lib/onboarding/services.ts`: `void enqueueVaultCollection(created.id);` (before `return { id: created.id, created: true }`)
- `src/lib/clients/upsert.ts`: `void enqueueVaultCollection(account.id);`
- `src/lib/clients/reconcile.ts` (both sites, inside `if (!dryRun)`): `void enqueueVaultCollection(account.id);`

Existing tests for those modules mock prisma; add `jest.mock("@/lib/vault/queue", () => ({ enqueueVaultCollection: jest.fn() }))` to any of their test files that now fail on the Redis import.

- [ ] **Step 4: Run** the new test + `npx jest src/actions src/lib/clients src/lib/onboarding` → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(vault): create client collections on client creation`

---

### Task 5: Audit + the credential-row save engine

**Files:** Create `src/lib/vault/audit.ts`, `src/lib/vault/rows.ts`, `src/lib/vault/__tests__/rows.test.ts`.

**Interfaces:**
- Consumes: `ensureClientVaultCollection` (Task 4), `createLogin` / `updateLogin` (Task 3), `isVaultConfigured`, `CredRow` (Task 1).
- Produces:
  - `recordVaultAudit(a: { action: VaultAction; role: string; source: "ui" | "api" | "mcp" | "system"; userId?: string | null; vaultItemId?: string | null; collectionName?: string | null; projectId?: string | null; sectionKey?: string | null; rowId?: string | null; vaultEntryId?: string | null }): Promise<void>` (never throws)
  - `type VaultActor = { userId: string | null; role: string; source: "ui" | "api" | "mcp" | "system" }`
  - `class VaultSaveError extends Error`
  - `rowFields(sectionKey: string, row: CredRow): { name: string; url: string | null; username: string | null }`
  - `vaultCredentialRows(args: { projectId: string; clientAccountId: string | null; sectionKey: string; incoming: CredRow[]; existing: CredRow[]; actor: VaultActor }): Promise<CredRow[]>` — returns the rows to persist.

Rules (in order, per incoming row; `prev` = existing row with the same `_id`):
1. `_id` missing → assign `genRowId()` (`crypto.randomUUID()`).
2. `vaultItemId = row.vaultItemId || prev?.vaultItemId || ""`; `newPw = (row.password ?? "").trim()`; `legacyPw = !vaultItemId ? (prev?.password ?? "").trim() : ""`; drop `passwordSet` from the stored row.
3. **Vault not configured:** store `password = newPw || legacyPw` (today's behavior), keep `vaultItemId` if any. Done.
4. Needs a secret written (`newPw` or `legacyPw` without `vaultItemId`) and `clientAccountId` is null → throw `VaultSaveError("Link this project to a client first — credentials are stored in the client's vault.")`.
5. `newPw` + `vaultItemId` → `updateLogin(vaultItemId, { collectionName, password: newPw, ...rowFields })`, audit `UPDATE`.
6. (`newPw` or `legacyPw`) without `vaultItemId` → `createLogin({ collectionName, ...rowFields, password, notes: "Added via MagnetOS" }, "return")`; when `duplicate` → `updateLogin(itemId, { collectionName, password })`; set `vaultItemId`; audit `CREATE` (or `MOVE` when it came from `legacyPw`).
7. No new secret, `vaultItemId` set, and name/url/username differ from `prev` → `updateLogin(vaultItemId, { collectionName, ...rowFields })`, audit `UPDATE`.
8. Stored row: `{ ...row, _id, vaultItemId, password: "" }` (omit `vaultItemId` key when empty).
9. Every `prev` row with a `vaultItemId` whose `_id` is not in the incoming set → audit `UNLINK` (vault item untouched).

- [ ] **Step 1: Failing tests** — `rows.test.ts`

```ts
jest.mock("@/lib/vault/collections", () => ({ ensureClientVaultCollection: jest.fn().mockResolvedValue({ name: "Clients/X", vaultCollectionId: "c1" }) }));
jest.mock("@/lib/vault/bridge", () => ({ createLogin: jest.fn(), updateLogin: jest.fn() }));
jest.mock("@/lib/vault/audit", () => ({ recordVaultAudit: jest.fn() }));

import { createLogin, updateLogin } from "@/lib/vault/bridge";
import { recordVaultAudit } from "@/lib/vault/audit";
import { vaultCredentialRows, VaultSaveError } from "@/lib/vault/rows";

const actor = { userId: "u1", role: "ADMIN", source: "ui" as const };
const env = process.env;
beforeEach(() => { jest.clearAllMocks(); process.env = { ...env, VAULT_BRIDGE_URL: "https://b", VAULT_BRIDGE_TOKEN: "t" }; });
afterEach(() => { process.env = env; });
const run = (incoming: Record<string, string>[], existing: Record<string, string>[] = [], clientAccountId: string | null = "cla") =>
  vaultCredentialRows({ projectId: "p1", clientAccountId, sectionKey: "allLogins", incoming, existing, actor });

it("creates a vault item for a new password and stores an empty password", async () => {
  (createLogin as jest.Mock).mockResolvedValue({ itemId: "v1", collectionId: "c1", duplicate: false });
  const out = await run([{ _id: "a", platform: "GoDaddy", profileLink: "https://godaddy.com", username: "joe", password: "pw1" }]);
  expect(createLogin).toHaveBeenCalledWith(expect.objectContaining({ collectionName: "Clients/X", name: "GoDaddy", url: "https://godaddy.com", username: "joe", password: "pw1" }), "return");
  expect(out).toEqual([{ _id: "a", platform: "GoDaddy", profileLink: "https://godaddy.com", username: "joe", password: "", vaultItemId: "v1" }]);
  expect(recordVaultAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "CREATE", vaultItemId: "v1", rowId: "a" }));
});

it("updates the existing item when the password changes", async () => {
  await run([{ _id: "a", platform: "GoDaddy", password: "pw2" }], [{ _id: "a", platform: "GoDaddy", password: "", vaultItemId: "v1" }]);
  expect(updateLogin).toHaveBeenCalledWith("v1", expect.objectContaining({ password: "pw2" }));
  expect(createLogin).not.toHaveBeenCalled();
});

it("keeps the vault link when the password field comes back blank (client dropped vaultItemId)", async () => {
  const out = await run([{ _id: "a", platform: "GoDaddy", password: "" }], [{ _id: "a", platform: "GoDaddy", password: "", vaultItemId: "v1" }]);
  expect(out[0]).toEqual(expect.objectContaining({ vaultItemId: "v1", password: "" }));
  expect(updateLogin).not.toHaveBeenCalled();
});

it("moves a legacy plaintext password into the vault on save", async () => {
  (createLogin as jest.Mock).mockResolvedValue({ itemId: "v7", collectionId: "c1", duplicate: false });
  const out = await run([{ _id: "a", platform: "WP", password: "" }], [{ _id: "a", platform: "WP", password: "legacy" }]);
  expect(createLogin).toHaveBeenCalledWith(expect.objectContaining({ password: "legacy" }), "return");
  expect(out[0].vaultItemId).toBe("v7");
  expect(recordVaultAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "MOVE" }));
});

it("updates the matching item on a duplicate", async () => {
  (createLogin as jest.Mock).mockResolvedValue({ itemId: "v3", collectionId: "c1", duplicate: true });
  await run([{ _id: "a", platform: "WP", password: "new" }]);
  expect(updateLogin).toHaveBeenCalledWith("v3", expect.objectContaining({ password: "new" }));
});

it("syncs metadata changes to the vault", async () => {
  await run([{ _id: "a", platform: "WordPress admin", password: "" }], [{ _id: "a", platform: "WP", password: "", vaultItemId: "v1" }]);
  expect(updateLogin).toHaveBeenCalledWith("v1", expect.objectContaining({ name: "WordPress admin" }));
});

it("audits unlinks for removed vaulted rows", async () => {
  await run([], [{ _id: "a", platform: "WP", password: "", vaultItemId: "v1" }]);
  expect(recordVaultAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "UNLINK", vaultItemId: "v1" }));
});

it("refuses to vault without a linked client", async () => {
  await expect(run([{ _id: "a", platform: "WP", password: "x" }], [], null)).rejects.toBeInstanceOf(VaultSaveError);
});

it("keeps plaintext behavior when the vault isn't configured", async () => {
  delete process.env.VAULT_BRIDGE_URL;
  const out = await run([{ _id: "a", platform: "WP", password: "" }], [{ _id: "a", platform: "WP", password: "legacy" }]);
  expect(out[0].password).toBe("legacy");
  expect(createLogin).not.toHaveBeenCalled();
});

it("assigns ids to rows that have none", async () => {
  const out = await run([{ platform: "FB", password: "" }]);
  expect(out[0]._id).toMatch(/[0-9a-f-]{36}/);
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** `src/lib/vault/audit.ts`

```ts
import type { VaultAction } from "@prisma/client";
import prisma from "@/lib/prisma";

export async function recordVaultAudit(a: {
  action: VaultAction;
  role: string;
  source: "ui" | "api" | "mcp" | "system";
  userId?: string | null;
  vaultItemId?: string | null;
  collectionName?: string | null;
  projectId?: string | null;
  sectionKey?: string | null;
  rowId?: string | null;
  vaultEntryId?: string | null;
}): Promise<void> {
  try {
    await prisma.vaultAudit.create({ data: { ...a, userId: a.userId ?? null } });
  } catch (err) {
    console.error("[vault] audit write failed:", (err as Error).message);
  }
}
```

`src/lib/vault/rows.ts`

```ts
import crypto from "node:crypto";
import { createLogin, updateLogin } from "@/lib/vault/bridge";
import { ensureClientVaultCollection } from "@/lib/vault/collections";
import { isVaultConfigured } from "@/lib/vault/config";
import { recordVaultAudit } from "@/lib/vault/audit";
import type { CredRow } from "@/lib/vault/redact";

export type VaultActor = { userId: string | null; role: string; source: "ui" | "api" | "mcp" | "system" };
export class VaultSaveError extends Error {}

const genRowId = () => crypto.randomUUID();

export function rowFields(_sectionKey: string, row: CredRow) {
  const name = (row.platform || row.site || row.label || "Login").trim();
  const url = (row.profileLink || row.liveLink || row.url || "").trim() || null;
  const username = (row.username || row.email || "").trim() || null;
  return { name, url, username };
}

const sameMeta = (a: ReturnType<typeof rowFields>, b: ReturnType<typeof rowFields>) =>
  a.name === b.name && a.url === b.url && a.username === b.username;

export async function vaultCredentialRows(args: {
  projectId: string;
  clientAccountId: string | null;
  sectionKey: string;
  incoming: CredRow[];
  existing: CredRow[];
  actor: VaultActor;
}): Promise<CredRow[]> {
  const { projectId, clientAccountId, sectionKey, actor } = args;
  const configured = isVaultConfigured();
  const prevById = new Map(args.existing.filter((r) => r._id).map((r) => [r._id, r]));
  let collection: { name: string } | null = null;
  const getCollection = async () => {
    if (!clientAccountId) throw new VaultSaveError("Link this project to a client first — credentials are stored in the client's vault.");
    collection ??= await ensureClientVaultCollection(clientAccountId);
    if (!collection) throw new VaultSaveError("Vault is not configured");
    return collection.name;
  };
  const audit = (action: "CREATE" | "UPDATE" | "MOVE" | "UNLINK", vaultItemId: string, rowId: string, collectionName: string | null) =>
    recordVaultAudit({ action, vaultItemId, collectionName, rowId, projectId, sectionKey, userId: actor.userId, role: actor.role, source: actor.source });

  const out: CredRow[] = [];
  for (const raw of args.incoming) {
    const { passwordSet: _ignored, ...row } = raw;
    const _id = row._id || genRowId();
    const prev = prevById.get(_id);
    let vaultItemId = row.vaultItemId || prev?.vaultItemId || "";
    const newPw = (row.password ?? "").trim();
    const legacyPw = vaultItemId ? "" : (prev?.password ?? "").trim();
    const fields = rowFields(sectionKey, row);

    if (!configured) {
      out.push({ ...row, _id, password: newPw || legacyPw, ...(vaultItemId ? { vaultItemId } : {}) });
      continue;
    }

    const secret = newPw || legacyPw;
    if (secret && vaultItemId) {
      const collectionName = await getCollection();
      await updateLogin(vaultItemId, { collectionName, password: secret, ...fields });
      await audit("UPDATE", vaultItemId, _id, collectionName);
    } else if (secret) {
      const collectionName = await getCollection();
      const res = await createLogin({ collectionName, ...fields, password: secret, notes: "Added via MagnetOS" }, "return");
      if (res.duplicate) await updateLogin(res.itemId, { collectionName, password: secret });
      vaultItemId = res.itemId;
      await audit(newPw ? "CREATE" : "MOVE", vaultItemId, _id, collectionName);
    } else if (vaultItemId && prev && !sameMeta(fields, rowFields(sectionKey, prev))) {
      const collectionName = await getCollection();
      await updateLogin(vaultItemId, { collectionName, ...fields });
      await audit("UPDATE", vaultItemId, _id, collectionName);
    }

    const stored: CredRow = { ...row, _id, password: "" };
    if (vaultItemId) stored.vaultItemId = vaultItemId;
    else delete stored.vaultItemId;
    out.push(stored);
  }

  const kept = new Set(out.map((r) => r._id));
  for (const prev of args.existing) {
    if (prev.vaultItemId && prev._id && !kept.has(prev._id)) await audit("UNLINK", prev.vaultItemId, prev._id, null);
  }
  return out;
}
```

- [ ] **Step 4: Run** → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(vault): credential-row save engine + audit`

---

### Task 6: Route every credential write through the vault

**Files:** Modify `src/actions/overview.ts` (`updateSectionData`, `addCredential`, `updateCredential`, `deleteCredential`), `src/app/api/projects/[projectId]/overview/credentials/route.ts` (POST), `.../credentials/[credentialId]/route.ts` (PATCH). Test: `src/actions/__tests__/overview-vault.test.ts`.

**Interfaces:**
- Consumes: `vaultCredentialRows`, `VaultSaveError`, `CREDENTIAL_SECTIONS`, `redactSectionData`, `ensureClientVaultCollection`, `createLogin`, `updateLogin`, `recordVaultAudit`.
- Produces: `updateSectionData(projectId, sectionKey, data)` now returns `ActionResult & { rows?: CredRow[] }` (redacted rows for credential sections, so the table can replace its local state); `vaultSingleCredential(args: { projectId: string; clientAccountId: string | null; name: string; url?: string | null; username?: string | null; password: string; vaultItemId?: string | null; actor: VaultActor }): Promise<string>` added to `src/lib/vault/rows.ts` (returns the item id).

- [ ] **Step 1: Failing tests** — mock prisma (`projectOverview.findUnique/upsert`, `project.findUnique` returning `{ clientAccountId: "cla", clientUsers: [{ id: "u1" }] }`, `user.findUnique` → `{ role: "MEMBER" }`), `@/lib/auth` (`auth` → `{ user: { id: "u1" } }`), `@/lib/vault/rows` (`vaultCredentialRows` → returns incoming with `password: ""`), `next/cache`, `@/lib/clients/upsert`.

```ts
it("routes credential sections through the vault and stores the result", async () => {
  db.projectOverview.findUnique.mockResolvedValue({ sectionData: JSON.stringify({ allLogins: [{ _id: "a", password: "", vaultItemId: "v1" }] }) });
  (vaultCredentialRows as jest.Mock).mockImplementation(async ({ incoming }) => incoming.map((r: Record<string, string>) => ({ ...r, password: "", vaultItemId: "v2" })));
  const res = await updateSectionData("p1", "allLogins", [{ _id: "a", platform: "WP", password: "new" }]);
  expect(vaultCredentialRows).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p1", clientAccountId: "cla", sectionKey: "allLogins", existing: [{ _id: "a", password: "", vaultItemId: "v1" }] }));
  const saved = JSON.parse(db.projectOverview.upsert.mock.calls[0][0].update.sectionData);
  expect(saved.allLogins[0]).toEqual({ _id: "a", platform: "WP", password: "", vaultItemId: "v2" });
  expect(res).toEqual({ success: true, rows: [{ _id: "a", platform: "WP", password: "", vaultItemId: "v2", passwordSet: "1" }] });
});

it("leaves non-credential sections untouched", async () => {
  db.projectOverview.findUnique.mockResolvedValue({ sectionData: "{}" });
  await updateSectionData("p1", "keywords", [{ keyword: "x" }]);
  expect(vaultCredentialRows).not.toHaveBeenCalled();
});

it("surfaces a VaultSaveError as a failed save without writing", async () => {
  db.projectOverview.findUnique.mockResolvedValue({ sectionData: "{}" });
  (vaultCredentialRows as jest.Mock).mockRejectedValue(new VaultSaveError("Link this project to a client first"));
  expect(await updateSectionData("p1", "allLogins", [{ _id: "a", password: "x" }])).toEqual({ success: false, error: "Link this project to a client first" });
  expect(db.projectOverview.upsert).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement.**
  - `ensureProjectAccess` also selects `clientAccountId` and returns `{ project, role }` (callers use `project`). Add `role` from the user lookup.
  - `updateSectionData`: after loading `current`, when `CREDENTIAL_SECTIONS.has(sectionKey) && Array.isArray(data)`:
    ```ts
    const existing = Array.isArray(current[sectionKey]) ? (current[sectionKey] as CredRow[]) : [];
    let rows: CredRow[];
    try {
      rows = await vaultCredentialRows({
        projectId, clientAccountId: project.clientAccountId, sectionKey,
        incoming: data as CredRow[], existing, actor: { userId, role, source: "ui" },
      });
    } catch (e) {
      if (e instanceof VaultSaveError || e instanceof VaultBridgeError) return { success: false, error: e.message };
      throw e;
    }
    data = rows;
    ```
    then write `merged` as today and return `{ success: true, rows: (redactSectionData({ [sectionKey]: rows })[sectionKey] as CredRow[]) }` for credential sections, `{ success: true }` otherwise.
  - `vaultSingleCredential` (append to `rows.ts`): same create/update logic as one row (`vaultItemId` → `updateLogin`, else `createLogin(…, "return")` + duplicate update), audits `CREATE`/`UPDATE`, returns the item id; throws `VaultSaveError` when no `clientAccountId`.
  - `addCredential` / credentials POST route: if a non-empty `password` is given and `isVaultConfigured()`, call `vaultSingleCredential` and store `password: null, vaultItemId`. Return `redactCredential(created)`.
  - `updateCredential` / PATCH route: same, updating via the stored `vaultItemId`; return redacted.
  - `deleteCredential` / DELETE: if `vaultItemId`, `recordVaultAudit({ action: "UNLINK", … })` before deleting.
  - API routes use `actor: { userId: session user id, role, source: "api" }` via `getProjectAccess` (add `userId`/`role` to its result if missing).

- [ ] **Step 4: Run** new + existing overview tests → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(vault): vault every credential write`

---

### Task 7: Reveal (client rows) + limiter + redacted UI reads

**Files:** Create `src/lib/vault/rate-limit.ts`, `src/lib/vault/access.ts`, `src/actions/vault.ts`, tests `src/lib/vault/__tests__/rate-limit.test.ts`, `src/actions/__tests__/vault-reveal.test.ts`. Modify `src/actions/overview.ts` (`getProjectOverview` returns `redactSectionDataString(sectionData)` + redacted `credentials`).

**Interfaces:**
- Produces:
  - `checkRevealLimit(userId: string, now?: number): { ok: true } | { ok: false; retryAfterSec: number }` — 20 per rolling hour, in-memory (single Railway replica, same caveat as the scheduler); `__resetRevealLimit()` for tests.
  - `resolveProjectRevealAccess(projectId: string, userId: string): Promise<{ role: string; clientAccountId: string | null }>` — team role → OK; CLIENT → must be in `project.clientUsers`; otherwise throws `"Forbidden"`.
  - `revealRowPassword(projectId: string, sectionKey: string, rowId: string): Promise<{ ok: true; password: string } | { ok: false; error: string }>`
  - `revealCredentialPassword(credentialId: string): Promise<…same>` (OverviewCredential rows)

- [ ] **Step 1: Failing tests**

`rate-limit.test.ts`:

```ts
import { checkRevealLimit, __resetRevealLimit } from "@/lib/vault/rate-limit";
beforeEach(() => __resetRevealLimit());
it("allows 20 per hour then blocks, and recovers after the window", () => {
  const t0 = 1_000_000;
  for (let i = 0; i < 20; i++) expect(checkRevealLimit("u", t0 + i).ok).toBe(true);
  const blocked = checkRevealLimit("u", t0 + 30);
  expect(blocked.ok).toBe(false);
  expect(checkRevealLimit("u", t0 + 3_600_001).ok).toBe(true);
  expect(checkRevealLimit("other", t0).ok).toBe(true);
});
```

`vault-reveal.test.ts` (mock `@/lib/auth`, prisma `projectOverview.findUnique`, `project.findUnique`, `user.findUnique`, `vaultCollection.findUnique`, `@/lib/vault/bridge`, `@/lib/vault/audit`):

```ts
it("reveals a vaulted row for a linked client and audits first", async () => {
  asUser("u2", "CLIENT", { linked: true });
  sectionData({ allLogins: [{ _id: "a", password: "", vaultItemId: "v1" }] });
  db.vaultCollection.findUnique.mockResolvedValue({ name: "Clients/X" });
  (revealClientPassword as jest.Mock).mockResolvedValue("s3cret");
  expect(await revealRowPassword("p1", "allLogins", "a")).toEqual({ ok: true, password: "s3cret" });
  expect(revealClientPassword).toHaveBeenCalledWith("v1", "Clients/X");
  expect((recordVaultAudit as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan((revealClientPassword as jest.Mock).mock.invocationCallOrder[0]);
});

it("forbids a CLIENT who isn't linked to the project", async () => {
  asUser("u3", "CLIENT", { linked: false });
  expect(await revealRowPassword("p1", "allLogins", "a")).toEqual({ ok: false, error: "Forbidden" });
});

it("returns a legacy plaintext password (not yet moved) to the team", async () => {
  asUser("u1", "MEMBER", { linked: false });
  sectionData({ allLogins: [{ _id: "a", password: "legacy" }] });
  expect(await revealRowPassword("p1", "allLogins", "a")).toEqual({ ok: true, password: "legacy" });
  expect(revealClientPassword).not.toHaveBeenCalled();
});

it("rejects non-credential sections and unknown rows", async () => {
  asUser("u1", "ADMIN", { linked: false });
  sectionData({ allLogins: [] });
  expect(await revealRowPassword("p1", "keywords", "a")).toEqual({ ok: false, error: "Not a credential section" });
  expect(await revealRowPassword("p1", "allLogins", "zzz")).toEqual({ ok: false, error: "Credential not found" });
});

it("rate-limits", async () => {
  asUser("u1", "ADMIN", { linked: false });
  sectionData({ allLogins: [{ _id: "a", password: "legacy" }] });
  for (let i = 0; i < 20; i++) await revealRowPassword("p1", "allLogins", "a");
  expect(await revealRowPassword("p1", "allLogins", "a")).toEqual({ ok: false, error: expect.stringMatching(/Too many reveals/) });
});
```

(`asUser` / `sectionData` are small helpers at the top of the test that set the mocks: `auth` → `{ user: { id } }`, `user.findUnique` → `{ role }`, `project.findUnique` → `{ clientAccountId: "cla", clientUsers: linked ? [{ id }] : [] }`, `projectOverview.findUnique` → `{ sectionData: JSON.stringify(sd) }`; call `__resetRevealLimit()` in `beforeEach`.)

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement**

`src/lib/vault/rate-limit.ts`

```ts
const WINDOW_MS = 60 * 60 * 1000;
const LIMIT = 20;
const hits = new Map<string, number[]>();

export function __resetRevealLimit() { hits.clear(); }

// In-memory, per process: MagnetOS runs one Railway replica (same caveat as the cron scheduler).
export function checkRevealLimit(userId: string, now = Date.now()): { ok: true } | { ok: false; retryAfterSec: number } {
  const list = (hits.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= LIMIT) {
    hits.set(userId, list);
    return { ok: false, retryAfterSec: Math.ceil((WINDOW_MS - (now - list[0])) / 1000) };
  }
  list.push(now);
  hits.set(userId, list);
  return { ok: true };
}
```

`src/lib/vault/access.ts`

```ts
import prisma from "@/lib/prisma";

export const TEAM_ROLES = new Set(["ADMIN", "MANAGER", "MEMBER"]);

export async function resolveProjectRevealAccess(projectId: string, userId: string) {
  const [user, project] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
    prisma.project.findUnique({
      where: { id: projectId },
      select: { clientAccountId: true, clientUsers: { where: { id: userId }, select: { id: true } } },
    }),
  ]);
  if (!user || !project) throw new Error("Forbidden");
  if (TEAM_ROLES.has(user.role)) return { role: user.role, clientAccountId: project.clientAccountId };
  if (user.role === "CLIENT" && project.clientUsers.length > 0) return { role: user.role, clientAccountId: project.clientAccountId };
  throw new Error("Forbidden");
}
```

`src/actions/vault.ts` (start of file; Tasks 8–9 append)

```ts
"use server";

import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { CREDENTIAL_SECTIONS, type CredRow } from "@/lib/vault/redact";
import { resolveProjectRevealAccess } from "@/lib/vault/access";
import { checkRevealLimit } from "@/lib/vault/rate-limit";
import { recordVaultAudit } from "@/lib/vault/audit";
import { revealClientPassword } from "@/lib/vault/bridge";

type RevealResult = { ok: true; password: string } | { ok: false; error: string };

async function sessionUserId(): Promise<string | null> {
  const s = await auth();
  return s?.user?.id ?? null;
}

export async function revealRowPassword(projectId: string, sectionKey: string, rowId: string): Promise<RevealResult> {
  const userId = await sessionUserId();
  if (!userId) return { ok: false, error: "Unauthorized" };
  if (!CREDENTIAL_SECTIONS.has(sectionKey)) return { ok: false, error: "Not a credential section" };
  let access: { role: string; clientAccountId: string | null };
  try {
    access = await resolveProjectRevealAccess(projectId, userId);
  } catch {
    return { ok: false, error: "Forbidden" };
  }
  const overview = await prisma.projectOverview.findUnique({ where: { projectId }, select: { sectionData: true } });
  let rows: CredRow[] = [];
  try {
    const sd = overview?.sectionData ? (JSON.parse(overview.sectionData) as Record<string, unknown>) : {};
    rows = Array.isArray(sd[sectionKey]) ? (sd[sectionKey] as CredRow[]) : [];
  } catch { /* unreadable → not found */ }
  const row = rows.find((r) => r._id === rowId);
  if (!row) return { ok: false, error: "Credential not found" };

  const limit = checkRevealLimit(userId);
  if (!limit.ok) return { ok: false, error: `Too many reveals — try again in ${Math.ceil(limit.retryAfterSec / 60)} min` };

  const collection = row.vaultItemId && access.clientAccountId
    ? await prisma.vaultCollection.findUnique({ where: { clientAccountId: access.clientAccountId }, select: { name: true } })
    : null;
  await recordVaultAudit({
    action: "REVEAL", role: access.role, source: "ui", userId, projectId, sectionKey, rowId,
    vaultItemId: row.vaultItemId || null, collectionName: collection?.name ?? null,
  });
  if (!row.vaultItemId) return row.password ? { ok: true, password: row.password } : { ok: false, error: "No password saved" };
  if (!collection) return { ok: false, error: "This client's vault collection is missing" };
  try {
    return { ok: true, password: await revealClientPassword(row.vaultItemId, collection.name) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Vault unavailable" };
  }
}
```

`revealCredentialPassword(credentialId)`: same checks against `OverviewCredential` (load `{ password, vaultItemId, overview: { projectId } }`), sectionKey `null`, rowId `credentialId`.

`getProjectOverview` in `overview.ts`: return `{ ...overview, sectionData: redactSectionDataString(overview.sectionData), credentials: overview.credentials.map(redactCredential) }` — update the `FullOverview` type so `credentials` is the redacted shape (`Omit<OverviewCredential, "password"> & { passwordSet: boolean }`); fix any compile errors in consumers (the UI only reads `sectionData`).

- [ ] **Step 4: Run** → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(vault): audited, rate-limited password reveal`

---

### Task 8: Move existing passwords into the vault

**Files:** Append to `src/actions/vault.ts`; test `src/actions/__tests__/vault-move.test.ts`.

**Interfaces:**
- Consumes: `vaultCredentialRows` (Task 5), `CREDENTIAL_SECTIONS`, `requireAdmin` (`@/lib/agents/auth`), `isVaultConfigured`.
- Produces: `countLegacyPasswords(): Promise<{ projects: number; passwords: number }>` (ADMIN); `moveProjectCredentialsToVault(projectId: string): Promise<{ moved: number; skipped: string | null }>` (ADMIN); `moveAllCredentialsToVault(): Promise<{ projects: number; moved: number; skipped: { projectId: string; name: string; reason: string }[] }>` (ADMIN).

Behavior: for each project with legacy passwords (a credential-section row with non-empty `password` and no `vaultItemId`), run `vaultCredentialRows` with `incoming = existing = current rows` (Task 5's rule 6 moves `legacyPw`), `actor = { userId, role: "ADMIN", source: "system" }`, then persist the section. Projects without `clientAccountId` → skipped with reason `"No linked client"`. Sequential (bridge-friendly). Idempotent: already-vaulted rows are untouched.

- [ ] **Step 1: Failing tests** (mock prisma `projectOverview.findMany/update`, `project.findMany`, `@/lib/vault/rows`, `@/lib/agents/auth` `requireAdmin` → `{ userId: "u1", role: "ADMIN" }`, env configured):

```ts
it("moves legacy rows per project and skips projects without a client", async () => {
  db.projectOverview.findMany.mockResolvedValue([
    { projectId: "p1", sectionData: JSON.stringify({ allLogins: [{ _id: "a", password: "x" }], keywords: [] }), project: { name: "A", clientAccountId: "c1" } },
    { projectId: "p2", sectionData: JSON.stringify({ socialMediaAudit: [{ platform: "FB", password: "y" }] }), project: { name: "B", clientAccountId: null } },
    { projectId: "p3", sectionData: JSON.stringify({ allLogins: [{ _id: "b", password: "", vaultItemId: "v" }] }), project: { name: "C", clientAccountId: "c3" } },
  ]);
  (vaultCredentialRows as jest.Mock).mockImplementation(async ({ incoming }) => incoming.map((r: Record<string, string>) => ({ ...r, password: "", vaultItemId: "new" })));
  const res = await moveAllCredentialsToVault();
  expect(res).toEqual({ projects: 1, moved: 1, skipped: [{ projectId: "p2", name: "B", reason: "No linked client" }] });
  expect(vaultCredentialRows).toHaveBeenCalledTimes(1);
  const saved = JSON.parse(db.projectOverview.update.mock.calls[0][0].data.sectionData);
  expect(saved.allLogins[0]).toEqual({ _id: "a", password: "", vaultItemId: "new" });
  expect(saved.keywords).toEqual([]);
});
```

- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** (append to `src/actions/vault.ts`; import `requireAdmin` from `@/lib/agents/auth`, `vaultCredentialRows` from `@/lib/vault/rows`, `isVaultConfigured` from `@/lib/vault/config`, `revalidatePath` from `next/cache`).

```ts
function legacyRows(sd: Record<string, unknown>): { key: string; rows: CredRow[]; legacy: number }[] {
  const out: { key: string; rows: CredRow[]; legacy: number }[] = [];
  for (const key of CREDENTIAL_SECTIONS) {
    const rows = Array.isArray(sd[key]) ? (sd[key] as CredRow[]) : [];
    const legacy = rows.filter((r) => (r.password ?? "").trim() && !r.vaultItemId).length;
    if (legacy) out.push({ key, rows, legacy });
  }
  return out;
}

async function loadOverviews(projectId?: string) {
  return prisma.projectOverview.findMany({
    where: { sectionData: { not: null }, ...(projectId ? { projectId } : {}) },
    select: { projectId: true, sectionData: true, project: { select: { name: true, clientAccountId: true } } },
  });
}

export async function countLegacyPasswords() {
  await requireAdmin();
  let projects = 0, passwords = 0;
  for (const o of await loadOverviews()) {
    const n = legacyRows(JSON.parse(o.sectionData!) as Record<string, unknown>).reduce((s, x) => s + x.legacy, 0);
    if (n) { projects += 1; passwords += n; }
  }
  return { projects, passwords };
}

async function moveOne(o: Awaited<ReturnType<typeof loadOverviews>>[number], userId: string) {
  const sd = JSON.parse(o.sectionData!) as Record<string, unknown>;
  const sections = legacyRows(sd);
  if (!sections.length) return { moved: 0, skipped: null as string | null };
  if (!o.project.clientAccountId) return { moved: 0, skipped: "No linked client" };
  let moved = 0;
  for (const s of sections) {
    sd[s.key] = await vaultCredentialRows({
      projectId: o.projectId, clientAccountId: o.project.clientAccountId, sectionKey: s.key,
      incoming: s.rows, existing: s.rows, actor: { userId, role: "ADMIN", source: "system" },
    });
    moved += s.legacy;
  }
  await prisma.projectOverview.update({ where: { projectId: o.projectId }, data: { sectionData: JSON.stringify(sd) } });
  return { moved, skipped: null };
}

export async function moveProjectCredentialsToVault(projectId: string) {
  const { userId } = await requireAdmin();
  if (!isVaultConfigured()) return { moved: 0, skipped: "Vault is not configured" };
  const [o] = await loadOverviews(projectId);
  const res = o ? await moveOne(o, userId) : { moved: 0, skipped: null };
  revalidatePath(`/projects/${projectId}`);
  return res;
}

export async function moveAllCredentialsToVault() {
  const { userId } = await requireAdmin();
  if (!isVaultConfigured()) return { projects: 0, moved: 0, skipped: [{ projectId: "", name: "", reason: "Vault is not configured" }] };
  let projects = 0, moved = 0;
  const skipped: { projectId: string; name: string; reason: string }[] = [];
  for (const o of await loadOverviews()) {
    try {
      const r = await moveOne(o, userId);
      if (r.skipped) skipped.push({ projectId: o.projectId, name: o.project.name, reason: r.skipped });
      else if (r.moved) { projects += 1; moved += r.moved; }
    } catch (e) {
      skipped.push({ projectId: o.projectId, name: o.project.name, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { projects, moved, skipped };
}
```

- [ ] **Step 4: Run** → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(vault): move legacy credential passwords into the vault`

---

### Task 9: Tools → Vault actions (company + client logins + audit)

**Files:** Append to `src/actions/vault.ts`; test `src/actions/__tests__/vault-tools.test.ts`.

**Interfaces:**
- Consumes: `listAgencyItems`, `revealAgencyPassword`, `createLogin`, `revealClientPassword` (Task 3), `ensureClientVaultCollection` (Task 4), `AGENCY_COLLECTION`, `isAgencyVaultConfigured`, `vaultWebUrl`, `checkRevealLimit`, `recordVaultAudit`, `requireAdminOrManager` (team: ADMIN/MANAGER/MEMBER), `requireAdmin`.
- Produces:
  - `getVaultStatus(): Promise<{ configured: boolean; agencyConfigured: boolean; webUrl: string | null; role: string }>`
  - `listAgencyCredentials(): Promise<{ id: string; name: string; url: string | null; username: string | null; collection: "Agency/Company" | "Agency/Tools"; revisionDate: string; canReveal: boolean; webUrl: string | null }[]>` (60 s in-memory cache of the bridge list; `webUrl` only for ADMIN)
  - `revealAgencyCredential(itemId: string): Promise<RevealResult>` — (1) find the item in the cached list; deny with "Admins and managers only" before calling the bridge when the viewer's role can't reveal that collection (Tools → any team role; Company → ADMIN/MANAGER); (2) rate limit; (3) write the REVEAL audit row; (4) call `revealAgencyPassword`; (5) re-check the tier against the collection **the bridge returns** and discard the password with the same error if it disagrees.
  - `saveVaultLogin(input: { scope: "CLIENT" | "AGENCY_COMPANY" | "AGENCY_TOOLS"; clientAccountId?: string; name: string; url?: string; username?: string; password: string; notes?: string }): Promise<{ ok: true; entryId: string } | { ok: false; error: string }>` — agency scopes use `onDuplicate: "error"` (409 → "Already in the vault"); CLIENT resolves the collection via `ensureClientVaultCollection` and uses `"error"` too (Tools page never overwrites); writes `VaultEntry` + audit `CREATE`.
  - `listVaultEntries(filter?: { clientAccountId?: string; scope?: VaultScope }): Promise<(VaultEntry & { clientName: string | null; createdByName: string | null })[]>` (team, newest 200)
  - `revealVaultEntry(entryId: string): Promise<RevealResult>` — CLIENT entries → `revealClientPassword`; agency entries → same tier rule as above.
  - `listVaultAudit(): Promise<(VaultAudit & { userName: string | null })[]>` (ADMIN, newest 300)
  - `listVaultClients(): Promise<{ id: string; businessName: string }[]>` — active clients for the picker (`status: "ACTIVE"`, per the "active clients only" rule).

- [ ] **Step 1: Failing tests** (mock the bridge, prisma, auth helpers):

```ts
it("marks Company items revealable only for admins/managers", async () => {
  asTeam("MEMBER");
  (listAgencyItems as jest.Mock).mockResolvedValue([
    { id: "t", name: "Ahrefs", url: null, username: "a", collection: "Agency/Tools", revisionDate: "d" },
    { id: "c", name: "Stripe", url: null, username: "s", collection: "Agency/Company", revisionDate: "d" },
  ]);
  const rows = await listAgencyCredentials();
  expect(rows.map((r) => [r.id, r.canReveal])).toEqual([["t", true], ["c", false]]);
  expect(rows.every((r) => r.webUrl === null)).toBe(true);
});

it("refuses a MEMBER revealing a Company item without calling the bridge reveal", async () => {
  asTeam("MEMBER");
  (listAgencyItems as jest.Mock).mockResolvedValue([{ id: "c", name: "Stripe", url: null, username: null, collection: "Agency/Company", revisionDate: "d" }]);
  expect(await revealAgencyCredential("c")).toEqual({ ok: false, error: "Admins and managers only" });
  expect(revealAgencyPassword).not.toHaveBeenCalled();
});

it("discards a password when the bridge reports a different collection", async () => {
  asTeam("MEMBER");
  (listAgencyItems as jest.Mock).mockResolvedValue([{ id: "t", name: "x", url: null, username: null, collection: "Agency/Tools", revisionDate: "d" }]);
  (revealAgencyPassword as jest.Mock).mockResolvedValue({ password: "p", collection: "Agency/Company" });
  expect(await revealAgencyCredential("t")).toEqual({ ok: false, error: "Admins and managers only" });
});

it("saves agency logins create-only and maps duplicates", async () => {
  asTeam("MEMBER");
  (createLogin as jest.Mock).mockRejectedValue(Object.assign(new VaultBridgeError("dup", 409, "DUPLICATE")));
  expect(await saveVaultLogin({ scope: "AGENCY_TOOLS", name: "Ahrefs", password: "p" })).toEqual({ ok: false, error: "Already in the vault" });
  expect(createLogin).toHaveBeenCalledWith(expect.objectContaining({ collectionName: "Agency/Tools" }), "error");
});
```

(`asTeam(role)` sets `requireAdminOrManager` → `{ userId: "u1", role }` and `auth` → user u1; call a cache-reset export `__resetAgencyCache()` in `beforeEach`.)

- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the functions listed under Interfaces in `src/actions/vault.ts` (reuse `RevealResult`, `checkRevealLimit`, `recordVaultAudit`; the agency cache is a module-level `{ at: number; items: AgencyItem[] } | null` with a 60 000 ms TTL, and `__resetAgencyCache` resets it; `const canRevealTier = (role: string, collection: string) => collection === "Agency/Tools" ? TEAM_ROLES.has(role) : role === "ADMIN" || role === "MANAGER";`).
- [ ] **Step 4: Run** → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(vault): company credentials + Tools → Vault actions`

---

### Task 10: Client Details credential table (UI)

**Files:** Create `src/components/project/credential-password-cell.tsx`. Modify `src/components/project/project-overview.tsx` (`TableCell` password branch, `TableTab` props, `save`, credential banner).

**Interfaces:**
- Consumes: `revealRowPassword`, `countLegacyPasswords` is admin-global — use `moveProjectCredentialsToVault(projectId)` for the per-project button; `getVaultStatus`; `updateSectionData` now returns `{ success, error?, rows? }`.
- Produces: `<CredentialPasswordCell projectId sectionKey row editing value onChange webUrl />`.

- [ ] **Step 1: Build the cell** — `credential-password-cell.tsx`

```tsx
"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Eye, EyeOff, Copy, Loader2, Lock, ExternalLink } from "lucide-react";
import { Input } from "@/components/ui/input";
import { revealRowPassword } from "@/actions/vault";

// Passwords never arrive with the page. "Reveal" asks the server (audited,
// rate-limited) and shows the value for 30 s.
export function CredentialPasswordCell({
  projectId, sectionKey, row, editing, value, onChange, webUrl,
}: {
  projectId: string;
  sectionKey: string;
  row: Record<string, string>;
  editing: boolean;
  value: string;
  onChange: (v: string) => void;
  webUrl: string | null;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const vaulted = !!row.vaultItemId;
  const hasSecret = row.passwordSet === "1" || vaulted;

  useEffect(() => {
    if (shown === null) return;
    const t = setTimeout(() => setShown(null), 30_000);
    return () => clearTimeout(t);
  }, [shown]);

  if (editing) {
    return (
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={hasSecret ? "Leave blank to keep" : "Password"}
        autoComplete="new-password"
        type="password"
        className="h-7 text-xs px-1.5"
      />
    );
  }
  if (!hasSecret) return <span className="text-muted-foreground">—</span>;

  function reveal() {
    start(async () => {
      const r = await revealRowPassword(projectId, sectionKey, row._id);
      if (r.ok) setShown(r.password);
      else toast.error(r.error);
    });
  }

  return (
    <div className="flex items-center gap-1 min-w-0">
      {vaulted && <Lock className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Stored in Vaultwarden" />}
      <span className="text-xs font-mono truncate">{shown ?? "••••••••"}</span>
      {shown === null ? (
        <button onClick={reveal} disabled={pending} title="Reveal (logged)" className="text-muted-foreground hover:text-foreground">
          {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Eye className="h-3 w-3" />}
        </button>
      ) : (
        <>
          <button onClick={() => setShown(null)} title="Hide" className="text-muted-foreground hover:text-foreground"><EyeOff className="h-3 w-3" /></button>
          <button onClick={() => { navigator.clipboard.writeText(shown); toast.success("Copied"); }} title="Copy" className="text-muted-foreground hover:text-foreground"><Copy className="h-3 w-3" /></button>
        </>
      )}
      {vaulted && webUrl && (
        <a href={`${webUrl}/#/vault?itemId=${encodeURIComponent(row.vaultItemId)}`} target="_blank" rel="noreferrer" title="Open in Vaultwarden" className="text-muted-foreground hover:text-foreground">
          <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Wire it in `project-overview.tsx`.**
  - `TableTab` gets `projectId: string` and `vaultWebUrl: string | null` props; in the cell loop, when `col.type === "password" && CREDENTIAL_TAB_IDS_ALL.has(sectionId)` (a new `const CREDENTIAL_TAB_IDS_ALL = new Set(["allLogins", "socialMediaAudit", "social", "web20"])`), render `<CredentialPasswordCell projectId={projectId} sectionKey={sectionId} row={row} editing={isEditing} value={row.password ?? ""} onChange={(v) => updateCell(row._id, "password", v)} webUrl={vaultWebUrl} />` instead of `TableCell`.
  - `onSave` becomes `(rows: Row[]) => Promise<Row[] | null>`; `handleSave` does `const next = await onSave(rows); if (next) setRows(next.map((r) => ({ ...r, _id: r._id || genId() })));` so typed passwords disappear from memory after saving.
  - `save` in `ProjectOverview`: `const res = await updateSectionData(projectId, sectionKey, data); if (!res.success) { toast.error(res.error ?? "Save failed"); return null; } return res.rows ?? null;`
  - `ProjectOverview` gains props `vaultWebUrl?: string | null` and `isAdmin?: boolean`; the server component that renders `ProjectOverview` (find with `grep -rn "<ProjectOverview" src`) passes `vaultWebUrl={(await getVaultStatus()).webUrl}` only for team roles (CLIENT → `null`) and `isAdmin`.
  - When `isAdmin` and the credentials section has legacy rows (`rows.some(r => r.passwordSet === "1" && !r.vaultItemId)`), show above the table: an amber note *"N passwords are still stored in MagnetOS."* + **Move to vault** button → `moveProjectCredentialsToVault(projectId)` → `router.refresh()`.
- [ ] **Step 3: Verify** — `npx tsc --noEmit`, `npm run lint`. User runs `npm run dev`: open a project → Credentials. Legacy row → Reveal works (audit row created: check `VaultAudit` via `npx prisma studio`). With the bridge not configured, editing a password still saves (plaintext path) and the cell shows ••• after save. CLIENT user on their project sees Reveal; another client's project is forbidden. Light + dark.
- [ ] **Step 4: Commit (only if asked)** — `feat(vault): reveal + vault badge in the Credentials table`

---

### Task 11: Tools → Vault page

**Files:** Create `src/app/(dashboard)/tools/vault/page.tsx`, `src/components/tools/vault/VaultView.tsx`, `src/components/tools/vault/SaveLoginDialog.tsx`, `src/components/tools/vault/RevealButton.tsx`. Modify `src/components/shared/sidebar.tsx`.

**Interfaces:**
- Consumes: `getVaultStatus`, `listAgencyCredentials`, `revealAgencyCredential`, `saveVaultLogin`, `listVaultEntries`, `revealVaultEntry`, `listVaultAudit`, `listVaultClients`, `countLegacyPasswords`, `moveAllCredentialsToVault` (Tasks 8–9).

- [ ] **Step 1: Page** — `page.tsx`

```tsx
import { KeyRound } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getVaultStatus } from "@/actions/vault";
import { VaultView } from "@/components/tools/vault/VaultView";

export const dynamic = "force-dynamic";

export default async function VaultPage() {
  await requireAdminOrManager(); // any team role; CLIENT users are rejected
  const status = await getVaultStatus();
  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8 space-y-6">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-600 dark:text-emerald-400">
            <KeyRound className="h-3.5 w-3.5" />
            Tools · Vault
          </p>
          <div className="flex-1 h-px bg-gradient-to-r from-emerald-500/40 via-border/60 to-transparent" />
        </div>
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight leading-none">Credentials</h1>
          <p className="mt-2 max-w-2xl text-[13.5px] text-muted-foreground leading-relaxed">
            Company and client logins, stored in Vaultwarden. Every reveal is logged.
          </p>
        </div>
      </header>
      {status.configured ? (
        <VaultView status={status} />
      ) : (
        <div className="rounded-2xl border border-dashed border-border/60 px-6 py-10 text-center">
          <p className="text-[14px] font-medium">Vault isn&apos;t configured</p>
          <p className="mt-1 text-[12.5px] text-muted-foreground">Set VAULT_BRIDGE_URL and VAULT_BRIDGE_TOKEN (and VAULT_BRIDGE_AGENCY_TOKEN for company logins).</p>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: `VaultView`** — client component with three tabs (same tab-bar styling as `GbpManagerView`: emerald underline):
  - **Company** (default): `useEffect` → `listAgencyCredentials()`; search input (filters name/url/username); table columns Name, URL (link, host only), Username, Collection chip (`Agency/Tools` sky, `Agency/Company` amber), Last changed (`formatDistanceToNow`), Password (`<RevealButton>` when `canReveal`, else a `Lock` icon + tooltip "Admins and managers only"), and an Open-in-Vaultwarden icon when `webUrl`. Header button **Save login** → `SaveLoginDialog` with scope choices `AGENCY_TOOLS` / `AGENCY_COMPANY`. When `!status.agencyConfigured`, the tab shows a dashed empty state explaining `VAULT_BRIDGE_AGENCY_TOKEN`.
  - **Client logins**: **Save login** → `SaveLoginDialog` with scope `CLIENT` + client picker (`listVaultClients()`); table from `listVaultEntries()` with client, name, URL, username, created by, date, `<RevealButton>` → `revealVaultEntry(id)`.
  - **Audit** (only when `status.role === "ADMIN"`): `listVaultAudit()` table (when, who, action chip, collection, project/section). Also an admin card **"Passwords still stored in MagnetOS: N in M projects"** from `countLegacyPasswords()` with **Move all to vault** → `moveAllCredentialsToVault()`; show the result (`moved`, `skipped` list) in a toast + inline list.
- [ ] **Step 3: `RevealButton`** — props `{ reveal: () => Promise<{ ok: true; password: string } | { ok: false; error: string }> }`; same 30 s show/hide/copy behavior as `CredentialPasswordCell`.
- [ ] **Step 4: `SaveLoginDialog`** — shadcn `Dialog` with fields scope (fixed per tab or picker), client (CLIENT only), name*, URL, username, password* (`type="password"`, `autoComplete="new-password"`), notes; submit → `saveVaultLogin`; on `ok` toast "Saved to Vaultwarden", clear the password field, refresh the list; on error show it inline above the buttons.
- [ ] **Step 5: Sidebar** — in `sidebar.tsx`, the Tools group is admin/manager only today; the vault must be visible to members too. Add a team-visible item: when the user is ADMIN/MANAGER/MEMBER, append `{ title: "Vault", href: "/tools/vault", icon: KeyRound }` to `toolsItems` (restructure: `const toolsItems = [ ...(isAdminOrManager ? [LSA, GBP] : []), ...(isTeam ? [Vault] : []) ]`, deriving `isTeam` the same way `isAdminOrManager` is derived, from the session role).
- [ ] **Step 6: Verify** — `tsc`, `lint`; browser: `/tools/vault` as ADMIN (all tabs), as MEMBER (no Audit, Company items locked), as CLIENT (redirect/forbidden). Light + dark, 375 px.
- [ ] **Step 7: Commit (only if asked)** — `feat(vault): Tools → Vault page`

---

### Task 12: Docs, env, full verification

**Files:** Modify `CLAUDE.md` (new "Vault Credentials" section + env block), `docs/superpowers/goals/2026-09-27-bryce-roadmap.md` (goal 3 boxes), `MM-Task-Tracker.md` / `src/components/admin/api-docs-content.tsx` (note that `get_project_overview` + social-media-audit GET redact passwords and expose `passwordSet`).

- [ ] **Step 1:** Env block in `CLAUDE.md`:

```env
# Vault (Vaultwarden via vault-bridge on srv1176248). Unset → plaintext legacy
# behavior for writes, reveal reads legacy values, no collections created.
VAULT_BRIDGE_URL="https://vault-bridge.srv1176248.hstgr.cloud"
VAULT_BRIDGE_TOKEN="..."          # client routes (collections, client logins, client reveal)
VAULT_BRIDGE_AGENCY_TOKEN="..."   # agency list + reveal only
VAULTWARDEN_WEB_URL="https://vaultwarden-g3bj.srv1176248.hstgr.cloud"
```

- [ ] **Step 2:** `npx tsc --noEmit`, `npm run lint`, `npx jest` → all green.
- [ ] **Step 3: Commit (only if asked)** — `docs: vault credentials`

---

## Part B — vault-bridge (repo `D:\Magnet Marketing\magnetos\claude-sidecar`, folder `vault-bridge/`)

### Task 13: Bridge core (routes + bw client)

**Files:** Create `vault-bridge/package.json`, `tsconfig.json`, `vitest.config.ts`, `src/config.ts`, `src/names.ts`, `src/rate.ts`, `src/bw.ts`, `src/server.ts`, `src/index.ts`, `test/server.test.ts`, `test/names.test.ts`.

**Interfaces:**
- Produces: `buildServer(deps: { writer: BwLike; reader: BwLike; agency: BwLike; cfg: BridgeConfig }): FastifyInstance`; `interface BwLike { status(): Promise<string>; sync(): Promise<void>; listOrgCollections(): Promise<{ id: string; name: string }[]>; createOrgCollection(name: string, groups: { id: string; readOnly: boolean; hidePasswords: boolean; manage: boolean }[]): Promise<{ id: string; name: string }>; listItems(collectionId: string): Promise<BwItem[]>; getItem(id: string): Promise<BwItem>; createItem(item: NewBwItem): Promise<BwItem>; editItem(id: string, item: BwItem): Promise<BwItem> }`; `type BwItem = { id: string; name: string; notes: string | null; collectionIds: string[]; organizationId: string; revisionDate: string; login: { username: string | null; password: string | null; uris: { uri: string; match: null }[] } }`.
- Config (env): `VW_ORG_ID`, `VW_TEAM_GROUP_ID`, `VW_WRITER_GROUP_ID`, `VW_CLIENT_READER_GROUP_ID`, `VAULT_BRIDGE_TOKEN`, `VAULT_BRIDGE_AGENCY_TOKEN`, `BW_WRITER_URL` (default `http://127.0.0.1:8087`), `BW_READER_URL` (`:8088`), `BW_AGENCY_URL` (`:8089`), `PORT` (default `8090`).

Route contract (all JSON; errors `{ error, code }`):

| Route | Token | Behavior |
|---|---|---|
| `GET /health` | none | `{ ok, writer, reader, agency }` statuses (`"unlocked"` expected). No secrets. |
| `POST /collections/ensure {name}` | client | `name` must match `^Clients/[^/]+$` or be `Agency/Company`/`Agency/Tools`. Found → `{id,name,created:false}`. Missing `Clients/*` → create with groups `[team: edit, writer: manage, clientReader: readOnly]` → `created:true`. Missing agency → `404 NOT_FOUND`. |
| `POST /logins` | client | Validates `collectionName` like above, `name` (≤200), `password` (≤1000). Ensures the collection, `sync`, looks for an item in it with the same lowercase name + URL host; found → `onDuplicate:"return"` and a `Clients/*` collection → `{itemId, collectionId, duplicate:true}`, otherwise `409 DUPLICATE`. Else creates (type 1 login) → `{itemId, collectionId, duplicate:false}`. |
| `PUT /logins/:id` | client | `collectionName` must be `Clients/*` (else `403 FORBIDDEN`); item must have that collection id (else `403`); patches only provided fields. |
| `POST /reveal {itemId, collectionName}` | client | `Clients/*` only; uses **reader**; item must be in that collection; `{password}`; `Cache-Control: no-store`. |
| `GET /agency/items` | agency | Reader-agency lists `Agency/Company` + `Agency/Tools` items → `{items:[{id,name,url,username,collection,revisionDate}]}` (no passwords, no notes). |
| `POST /agency/reveal {itemId}` | agency | Item must be in `Agency/Company` or `Agency/Tools`; `{password, collection}`; `no-store`. |

Rate limits (fixed 60 s window, in memory): reveal routes 60/min, write routes 120/min → `429 RATE_LIMITED`.

- [ ] **Step 1: Scaffold** `vault-bridge/package.json`

```json
{
  "name": "vault-bridge",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": { "test": "vitest run", "start": "tsx src/index.ts" },
  "dependencies": { "fastify": "^5.2.0", "tsx": "^4.19.0" },
  "devDependencies": { "@types/node": "^22.10.0", "typescript": "^5.7.0", "vitest": "^2.1.0" }
}
```

Copy `tsconfig.json` + `vitest.config.ts` from the sidecar root. `npm install` in `vault-bridge/`.

- [ ] **Step 2: Failing tests** — `test/server.test.ts` builds the server with in-memory fakes:

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { buildServer } from "../src/server.js";
import type { BwLike, BwItem } from "../src/bw.js";

function fakeBw(collections: { id: string; name: string }[], items: BwItem[]): BwLike & { created: unknown[] } {
  const created: unknown[] = [];
  return {
    created,
    status: async () => "unlocked",
    sync: async () => {},
    listOrgCollections: async () => collections,
    createOrgCollection: async (name) => { const c = { id: `col-${collections.length}`, name }; collections.push(c); created.push({ collection: name }); return c; },
    listItems: async (cid) => items.filter((i) => i.collectionIds.includes(cid)),
    getItem: async (id) => { const i = items.find((x) => x.id === id); if (!i) throw new Error("Not found"); return i; },
    createItem: async (it) => { const i = { ...it, id: `item-${items.length}`, revisionDate: "d" } as BwItem; items.push(i); created.push(i); return i; },
    editItem: async (id, it) => { const idx = items.findIndex((x) => x.id === id); items[idx] = it; return it; },
  };
}

const cfg = { orgId: "org", teamGroupId: "gt", writerGroupId: "gw", clientReaderGroupId: "gr", clientToken: "ct", agencyToken: "at" };
const item = (id: string, name: string, cid: string, pw = "p", uri = "https://godaddy.com/login"): BwItem =>
  ({ id, name, notes: null, collectionIds: [cid], organizationId: "org", revisionDate: "d", login: { username: "u", password: pw, uris: [{ uri, match: null }] } });

let writer: ReturnType<typeof fakeBw>, reader: ReturnType<typeof fakeBw>, agency: ReturnType<typeof fakeBw>;
beforeEach(() => {
  const cols = [{ id: "cx", name: "Clients/X" }, { id: "ac", name: "Agency/Company" }, { id: "at", name: "Agency/Tools" }, { id: "ar", name: "Agency/Restricted" }];
  const items = [item("i1", "GoDaddy", "cx"), item("i2", "Stripe", "ac", "sk"), item("i3", "Ahrefs", "at", "ah"), item("i4", "Bank", "ar", "bank")];
  writer = fakeBw(cols, items);
  reader = fakeBw(cols.filter((c) => c.name.startsWith("Clients/")), items.filter((i) => i.collectionIds[0] === "cx"));
  agency = fakeBw(cols.filter((c) => c.name === "Agency/Company" || c.name === "Agency/Tools"), items.filter((i) => ["ac", "at"].includes(i.collectionIds[0])));
});
const app = () => buildServer({ writer, reader, agency, cfg });
const client = { authorization: "Bearer ct" };
const agencyH = { authorization: "Bearer at" };

describe("auth", () => {
  it("rejects missing/wrong tokens and swapped tokens", async () => {
    expect((await app().inject({ method: "POST", url: "/reveal", payload: {} })).statusCode).toBe(401);
    expect((await app().inject({ method: "GET", url: "/agency/items", headers: client })).statusCode).toBe(401);
    expect((await app().inject({ method: "POST", url: "/reveal", headers: agencyH, payload: {} })).statusCode).toBe(401);
  });
});

describe("collections", () => {
  it("creates missing client collections with the three groups", async () => {
    const r = await app().inject({ method: "POST", url: "/collections/ensure", headers: client, payload: { name: "Clients/New Co" } });
    expect(r.json()).toMatchObject({ name: "Clients/New Co", created: true });
  });
  it("never creates agency or restricted collections", async () => {
    expect((await app().inject({ method: "POST", url: "/collections/ensure", headers: client, payload: { name: "Agency/Restricted" } })).statusCode).toBe(400);
    expect((await app().inject({ method: "POST", url: "/collections/ensure", headers: client, payload: { name: "Clients/A/B" } })).statusCode).toBe(400);
  });
});

describe("logins", () => {
  it("creates a login and returns the id", async () => {
    const r = await app().inject({ method: "POST", url: "/logins", headers: client, payload: { collectionName: "Clients/X", name: "WordPress", url: "https://x.com/wp-admin", username: "a", password: "b", onDuplicate: "error" } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ collectionId: "cx", duplicate: false });
  });
  it("reports duplicates by name + host", async () => {
    const payload = { collectionName: "Clients/X", name: "godaddy", url: "https://GoDaddy.com/other", password: "b" };
    expect((await app().inject({ method: "POST", url: "/logins", headers: client, payload: { ...payload, onDuplicate: "error" } })).statusCode).toBe(409);
    expect((await app().inject({ method: "POST", url: "/logins", headers: client, payload: { ...payload, onDuplicate: "return" } })).json()).toMatchObject({ itemId: "i1", duplicate: true });
  });
  it("always refuses agency duplicates", async () => {
    const r = await app().inject({ method: "POST", url: "/logins", headers: client, payload: { collectionName: "Agency/Tools", name: "Ahrefs", url: "https://godaddy.com", password: "x", onDuplicate: "return" } });
    expect(r.statusCode).toBe(409);
  });
  it("updates client items only", async () => {
    expect((await app().inject({ method: "PUT", url: "/logins/i1", headers: client, payload: { collectionName: "Clients/X", password: "new" } })).statusCode).toBe(200);
    expect((await app().inject({ method: "PUT", url: "/logins/i2", headers: client, payload: { collectionName: "Agency/Company", password: "x" } })).statusCode).toBe(403);
    expect((await app().inject({ method: "PUT", url: "/logins/i2", headers: client, payload: { collectionName: "Clients/X", password: "x" } })).statusCode).toBe(403);
  });
});

describe("reveal", () => {
  it("reveals client items via the reader, with no-store", async () => {
    const r = await app().inject({ method: "POST", url: "/reveal", headers: client, payload: { itemId: "i1", collectionName: "Clients/X" } });
    expect(r.json()).toEqual({ password: "p" });
    expect(r.headers["cache-control"]).toBe("no-store");
  });
  it("never reveals agency items on the client route", async () => {
    expect((await app().inject({ method: "POST", url: "/reveal", headers: client, payload: { itemId: "i2", collectionName: "Agency/Company" } })).statusCode).toBe(403);
  });
  it("agency route lists and reveals Company + Tools but not Restricted", async () => {
    const list = (await app().inject({ method: "GET", url: "/agency/items", headers: agencyH })).json();
    expect(list.items.map((i: { id: string }) => i.id).sort()).toEqual(["i2", "i3"]);
    expect(JSON.stringify(list)).not.toContain("sk");
    expect((await app().inject({ method: "POST", url: "/agency/reveal", headers: agencyH, payload: { itemId: "i3" } })).json()).toEqual({ password: "ah", collection: "Agency/Tools" });
    // The real Agency Reader can't see Agency/Restricted at all, so this is 404 (not found) or 403.
    expect([403, 404]).toContain((await app().inject({ method: "POST", url: "/agency/reveal", headers: agencyH, payload: { itemId: "i4" } })).statusCode);
  });
});
```

- [ ] **Step 3: Run** `cd vault-bridge && npx vitest run` → FAIL.

- [ ] **Step 4: Implement.**

`src/names.ts`

```ts
export const AGENCY = ["Agency/Company", "Agency/Tools"] as const;
export type AgencyName = (typeof AGENCY)[number];
export const isClientCollection = (n: string) => /^Clients\/[^/\u0000-\u001f]{1,120}$/.test(n);
export const isAgencyCollection = (n: string): n is AgencyName => (AGENCY as readonly string[]).includes(n);
export const isAllowedCollection = (n: string) => isClientCollection(n) || isAgencyCollection(n);
export const hostOf = (u: string | null | undefined) => {
  if (!u) return "";
  try { return new URL(u.includes("://") ? u : `https://${u}`).hostname.toLowerCase().replace(/^www\./, ""); } catch { return u.toLowerCase(); }
};
```

`src/rate.ts`

```ts
export function limiter(max: number, windowMs = 60_000) {
  let start = Date.now(), count = 0;
  return () => {
    const now = Date.now();
    if (now - start >= windowMs) { start = now; count = 0; }
    count += 1;
    return count <= max;
  };
}
```

`src/bw.ts` — `BwServe` class implementing `BwLike` against the `bw serve` Vault Management API (`{ success, data }` envelopes):

```ts
export type BwItem = {
  id: string; name: string; notes: string | null; collectionIds: string[]; organizationId: string; revisionDate: string;
  login: { username: string | null; password: string | null; uris: { uri: string; match: null }[] };
};
export type NewBwItem = Omit<BwItem, "id" | "revisionDate"> & { type: 1 };
export interface BwLike {
  status(): Promise<string>;
  sync(): Promise<void>;
  listOrgCollections(): Promise<{ id: string; name: string }[]>;
  createOrgCollection(name: string, groups: { id: string; readOnly: boolean; hidePasswords: boolean; manage: boolean }[]): Promise<{ id: string; name: string }>;
  listItems(collectionId: string): Promise<BwItem[]>;
  getItem(id: string): Promise<BwItem>;
  createItem(item: NewBwItem): Promise<BwItem>;
  editItem(id: string, item: BwItem): Promise<BwItem>;
}

export class BwServe implements BwLike {
  constructor(private base: string, private orgId: string) {}
  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await res.json().catch(() => ({}))) as { success?: boolean; data?: unknown; message?: string };
    if (!res.ok || j.success === false) throw new Error(j.message ?? `bw serve ${res.status}`);
    return j.data as T;
  }
  async status() { return (await this.req<{ template: { status: string } }>("/status")).template.status; }
  async sync() { await this.req("/sync", { method: "POST" }); }
  async listOrgCollections() {
    const d = await this.req<{ data: { id: string; name: string }[] }>(`/list/object/org-collections?organizationId=${this.orgId}`);
    return d.data.map(({ id, name }) => ({ id, name }));
  }
  async createOrgCollection(name: string, groups: { id: string; readOnly: boolean; hidePasswords: boolean; manage: boolean }[]) {
    return this.req<{ id: string; name: string }>(`/object/org-collection?organizationId=${this.orgId}`, {
      method: "POST",
      body: JSON.stringify({ organizationId: this.orgId, name, externalId: null, groups }),
    });
  }
  async listItems(collectionId: string) {
    return (await this.req<{ data: BwItem[] }>(`/list/object/items?organizationId=${this.orgId}&collectionId=${collectionId}`)).data;
  }
  getItem(id: string) { return this.req<BwItem>(`/object/item/${encodeURIComponent(id)}`); }
  createItem(item: NewBwItem) { return this.req<BwItem>("/object/item", { method: "POST", body: JSON.stringify(item) }); }
  editItem(id: string, item: BwItem) { return this.req<BwItem>(`/object/item/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(item) }); }
}
```

`src/config.ts`

```ts
export type BridgeConfig = { orgId: string; teamGroupId: string; writerGroupId: string; clientReaderGroupId: string; clientToken: string; agencyToken: string };
export function loadConfig(env = process.env): BridgeConfig & { writerUrl: string; readerUrl: string; agencyUrl: string; port: number } {
  const need = (k: string) => { const v = env[k]; if (!v) throw new Error(`Missing env ${k}`); return v; };
  const cfg = {
    orgId: need("VW_ORG_ID"), teamGroupId: need("VW_TEAM_GROUP_ID"), writerGroupId: need("VW_WRITER_GROUP_ID"),
    clientReaderGroupId: need("VW_CLIENT_READER_GROUP_ID"), clientToken: need("VAULT_BRIDGE_TOKEN"), agencyToken: need("VAULT_BRIDGE_AGENCY_TOKEN"),
    writerUrl: env.BW_WRITER_URL ?? "http://127.0.0.1:8087", readerUrl: env.BW_READER_URL ?? "http://127.0.0.1:8088",
    agencyUrl: env.BW_AGENCY_URL ?? "http://127.0.0.1:8089", port: Number(env.PORT ?? 8090),
  };
  if (cfg.clientToken === cfg.agencyToken) throw new Error("VAULT_BRIDGE_TOKEN and VAULT_BRIDGE_AGENCY_TOKEN must differ");
  return cfg;
}
```

`src/server.ts`

```ts
import crypto from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import type { BwLike, BwItem } from "./bw.js";
import type { BridgeConfig } from "./config.js";
import { isAllowedCollection, isAgencyCollection, isClientCollection, hostOf, AGENCY } from "./names.js";
import { limiter } from "./rate.js";

function tokenOk(header: string | undefined, expected: string) {
  if (!header?.toLowerCase().startsWith("bearer ")) return false;
  const a = Buffer.from(header.slice(7).trim()), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const fail = (reply: FastifyReply, status: number, code: string, error: string) => reply.code(status).send({ code, error });
const str = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : undefined);

export function buildServer(deps: { writer: BwLike; reader: BwLike; agency: BwLike; cfg: BridgeConfig }): FastifyInstance {
  const { writer, reader, agency, cfg } = deps;
  // Never log request bodies (they carry passwords).
  const app = Fastify({ logger: false, bodyLimit: 16_384 });
  const revealLimit = limiter(60), agencyRevealLimit = limiter(60), writeLimit = limiter(120);

  const guard = (token: string) => async (req: FastifyRequest, reply: FastifyReply) => {
    if (!tokenOk(req.headers.authorization, token)) return fail(reply, 401, "UNAUTHORIZED", "Unauthorized");
  };
  const clientAuth = { preHandler: guard(cfg.clientToken) };
  const agencyAuth = { preHandler: guard(cfg.agencyToken) };

  async function findCollection(bw: BwLike, name: string) {
    return (await bw.listOrgCollections()).find((c) => c.name === name) ?? null;
  }
  async function ensure(name: string) {
    const found = await findCollection(writer, name);
    if (found) return { ...found, created: false };
    if (!isClientCollection(name)) return null;
    const c = await writer.createOrgCollection(name, [
      { id: cfg.teamGroupId, readOnly: false, hidePasswords: false, manage: false },
      { id: cfg.writerGroupId, readOnly: false, hidePasswords: false, manage: true },
      { id: cfg.clientReaderGroupId, readOnly: true, hidePasswords: false, manage: false },
    ]);
    return { ...c, created: true };
  }

  app.get("/health", async () => {
    const s = async (bw: BwLike) => bw.status().catch(() => "unreachable");
    const [w, r, a] = await Promise.all([s(writer), s(reader), s(agency)]);
    return { ok: [w, r, a].every((x) => x === "unlocked"), writer: w, reader: r, agency: a };
  });

  app.post("/collections/ensure", clientAuth, async (req, reply) => {
    if (!writeLimit()) return fail(reply, 429, "RATE_LIMITED", "Too many requests");
    const name = str((req.body as Record<string, unknown>)?.name, 130);
    if (!name || !isAllowedCollection(name)) return fail(reply, 400, "BAD_NAME", "Collection name not allowed");
    const c = await ensure(name);
    if (!c) return fail(reply, 404, "NOT_FOUND", "Agency collection missing — create it in Vaultwarden");
    return { id: c.id, name: c.name, created: c.created };
  });

  app.post("/logins", clientAuth, async (req, reply) => {
    if (!writeLimit()) return fail(reply, 429, "RATE_LIMITED", "Too many requests");
    const b = (req.body ?? {}) as Record<string, unknown>;
    const collectionName = str(b.collectionName, 130), name = str(b.name, 200), password = str(b.password, 1000);
    if (!collectionName || !isAllowedCollection(collectionName)) return fail(reply, 400, "BAD_NAME", "Collection name not allowed");
    if (!name?.trim() || !password) return fail(reply, 400, "BAD_INPUT", "name and password are required");
    const url = str(b.url, 2000) ?? null, username = str(b.username, 500) ?? null, notes = str(b.notes, 4000) ?? null;
    const col = await ensure(collectionName);
    if (!col) return fail(reply, 404, "NOT_FOUND", "Agency collection missing — create it in Vaultwarden");
    await writer.sync();
    const dup = (await writer.listItems(col.id)).find((i) => i.name.trim().toLowerCase() === name.trim().toLowerCase() && hostOf(i.login?.uris?.[0]?.uri) === hostOf(url));
    if (dup) {
      if (b.onDuplicate === "return" && isClientCollection(collectionName)) return { itemId: dup.id, collectionId: col.id, duplicate: true };
      return fail(reply, 409, "DUPLICATE", "Already in the vault");
    }
    const created = await writer.createItem({
      type: 1, organizationId: cfg.orgId, collectionIds: [col.id], name: name.trim(), notes,
      login: { username, password, uris: url ? [{ uri: url, match: null }] : [] },
    });
    return { itemId: created.id, collectionId: col.id, duplicate: false };
  });

  app.put("/logins/:id", clientAuth, async (req, reply) => {
    if (!writeLimit()) return fail(reply, 429, "RATE_LIMITED", "Too many requests");
    const { id } = req.params as { id: string };
    const b = (req.body ?? {}) as Record<string, unknown>;
    const collectionName = str(b.collectionName, 130);
    if (!collectionName || !isClientCollection(collectionName)) return fail(reply, 403, "FORBIDDEN", "Only client logins can be updated");
    const col = await findCollection(writer, collectionName);
    let item: BwItem;
    try { item = await writer.getItem(id); } catch { return fail(reply, 404, "NOT_FOUND", "Item not found"); }
    if (!col || !item.collectionIds.includes(col.id)) return fail(reply, 403, "FORBIDDEN", "Item is not in that collection");
    const next: BwItem = { ...item, login: { ...item.login } };
    const name = str(b.name, 200), url = str(b.url, 2000), username = str(b.username, 500), password = str(b.password, 1000), notes = str(b.notes, 4000);
    if (name) next.name = name.trim();
    if (username !== undefined) next.login.username = username || null;
    if (password) next.login.password = password;
    if (url !== undefined) next.login.uris = url ? [{ uri: url, match: null }] : [];
    if (notes !== undefined) next.notes = notes || null;
    await writer.editItem(id, next);
    return { ok: true };
  });

  app.post("/reveal", clientAuth, async (req, reply) => {
    if (!revealLimit()) return fail(reply, 429, "RATE_LIMITED", "Too many requests");
    const b = (req.body ?? {}) as Record<string, unknown>;
    const itemId = str(b.itemId, 100), collectionName = str(b.collectionName, 130);
    if (!itemId || !collectionName || !isClientCollection(collectionName)) return fail(reply, 403, "FORBIDDEN", "Client collections only");
    const col = await findCollection(reader, collectionName);
    let item: BwItem;
    try { item = await reader.getItem(itemId); } catch { return fail(reply, 404, "NOT_FOUND", "Item not found"); }
    if (!col || !item.collectionIds.includes(col.id)) return fail(reply, 403, "FORBIDDEN", "Item is not in that collection");
    reply.header("Cache-Control", "no-store");
    return { password: item.login?.password ?? "" };
  });

  async function agencyCollections() {
    return (await agency.listOrgCollections()).filter((c) => isAgencyCollection(c.name));
  }

  app.get("/agency/items", agencyAuth, async () => {
    const cols = await agencyCollections();
    const items: unknown[] = [];
    for (const c of cols) {
      for (const i of await agency.listItems(c.id)) {
        items.push({ id: i.id, name: i.name, url: i.login?.uris?.[0]?.uri ?? null, username: i.login?.username ?? null, collection: c.name, revisionDate: i.revisionDate });
      }
    }
    return { items };
  });

  app.post("/agency/reveal", agencyAuth, async (req, reply) => {
    if (!agencyRevealLimit()) return fail(reply, 429, "RATE_LIMITED", "Too many requests");
    const itemId = str((req.body as Record<string, unknown>)?.itemId, 100);
    if (!itemId) return fail(reply, 400, "BAD_INPUT", "itemId required");
    const cols = await agencyCollections();
    let item: BwItem;
    try { item = await agency.getItem(itemId); } catch { return fail(reply, 404, "NOT_FOUND", "Item not found"); }
    const col = cols.find((c) => item.collectionIds.includes(c.id));
    if (!col || !(AGENCY as readonly string[]).includes(col.name)) return fail(reply, 403, "FORBIDDEN", "Not a company or tools login");
    reply.header("Cache-Control", "no-store");
    return { password: item.login?.password ?? "", collection: col.name };
  });

  app.setErrorHandler((err, _req, reply) => { reply.code(502).send({ code: "UPSTREAM", error: "Vault error" }); void err; });
  return app;
}
```

`src/index.ts`

```ts
import { loadConfig } from "./config.js";
import { BwServe } from "./bw.js";
import { buildServer } from "./server.js";

const cfg = loadConfig();
const app = buildServer({
  writer: new BwServe(cfg.writerUrl, cfg.orgId),
  reader: new BwServe(cfg.readerUrl, cfg.orgId),
  agency: new BwServe(cfg.agencyUrl, cfg.orgId),
  cfg,
});
await app.listen({ host: "0.0.0.0", port: cfg.port });
console.log(`[vault-bridge] listening on :${cfg.port}`);
```

The test's agency fake can't see `i4` (Restricted), mirroring the real Agency Reader's access, so the route answers `404`.

- [ ] **Step 5: Run** `npx vitest run` → PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 6: Commit (only if asked, in the sidecar repo)** — `feat(vault-bridge): create-only vault bridge over bw serve`

---

### Task 14: Container, entrypoint, runbook

**Files:** Create `vault-bridge/Dockerfile`, `vault-bridge/entrypoint.sh`, `vault-bridge/README.md`, `vault-bridge/.env.example`; modify the sidecar root `README.md` (one line pointing at `vault-bridge/README.md`). The bridge is deployed on **srv1176248** (not the sidecar VPS), with its own `docker-compose.yml` in `vault-bridge/`.

- [ ] **Step 1: `Dockerfile`**

```dockerfile
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
RUN npm install -g @bitwarden/cli@2025
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
RUN chmod +x /app/entrypoint.sh && useradd -m bridge && chown -R bridge /app
USER bridge
EXPOSE 8090
HEALTHCHECK --interval=60s --timeout=10s CMD curl -fsS http://127.0.0.1:8090/health | grep -q '"ok":true' || exit 1
ENTRYPOINT ["/app/entrypoint.sh"]
```

- [ ] **Step 2: `entrypoint.sh`** (each account gets its own CLI data dir; passwords only come from env, never logged)

```sh
#!/bin/sh
set -eu

start_account() {
  name="$1"; port="$2"; id_var="$3"; secret_var="$4"; pw_var="$5"
  export BITWARDENCLI_APPDATA_DIR="/home/bridge/.bw-$name"
  mkdir -p "$BITWARDENCLI_APPDATA_DIR"
  bw config server "$VAULTWARDEN_URL" >/dev/null
  if ! bw login --check >/dev/null 2>&1; then
    BW_CLIENTID="$(printenv "$id_var")" BW_CLIENTSECRET="$(printenv "$secret_var")" bw login --apikey >/dev/null
  fi
  BW_PASSWORD="$(printenv "$pw_var")"
  export BW_PASSWORD
  BW_SESSION="$(bw unlock --passwordenv BW_PASSWORD --raw)"
  unset BW_PASSWORD
  BW_SESSION="$BW_SESSION" bw serve --hostname 127.0.0.1 --port "$port" &
  echo "[vault-bridge] $name session up on 127.0.0.1:$port"
}

start_account writer 8087 BW_WRITER_CLIENTID BW_WRITER_CLIENTSECRET BW_WRITER_PASSWORD
start_account reader 8088 BW_READER_CLIENTID BW_READER_CLIENTSECRET BW_READER_PASSWORD
start_account agency 8089 BW_AGENCY_CLIENTID BW_AGENCY_CLIENTSECRET BW_AGENCY_PASSWORD

# Give the three bw serve processes a moment to bind.
sleep 3
exec npx tsx src/index.ts
```

- [ ] **Step 3: `docker-compose.yml`** — one service `vault-bridge`, `build: .`, `restart: unless-stopped`, `env_file: /etc/vault-bridge/bridge.env` (root-owned, `chmod 600`), a named volume for `/home/bridge` (keeps CLI login state), port **not** published publicly — attach to the reverse proxy the box already uses for Vaultwarden (Traefik labels or an nginx `location` — confirm which during deploy; the README documents both).
- [ ] **Step 4: `.env.example`** — every variable from `loadConfig` + entrypoint (`VAULTWARDEN_URL`, three `BW_*_CLIENTID/CLIENTSECRET/PASSWORD` triples, `VW_ORG_ID`, the three group ids, two tokens) with comments, no real values.
- [ ] **Step 5: `README.md` runbook** — (1) Vaultwarden setup: create the three accounts + personal API keys (`user.` client ids, not org keys), groups **Team**, **MagnetOS Writer** (contains the writer), **MagnetOS Client Reader** (contains the client reader); give the writer "Can edit" + the Agency Reader "Can view" on `Agency/Company` + `Agency/Tools`; create `Agency/Restricted` with no MagnetOS access; copy the org id + group ids from the web vault URLs. (2) Verify a Manager can create collections on this Vaultwarden version; if not, make the writer Admin. (3) Put secrets in `/etc/vault-bridge/bridge.env` on the box (never in chat or git), `docker compose up -d --build`. (4) Proxy route + TLS. (5) `curl https://<bridge>/health` → `"ok":true`. (6) Token rotation: generate new tokens with `openssl rand -hex 32`, update the env file + Railway, restart both. (7) Troubleshooting: `health` shows `locked` → restart container; `401` from `bw login` → API key revoked.
- [ ] **Step 6:** `docker build -t vault-bridge .` locally succeeds (Docker Desktop), then **stop** — deploy is Task 15.
- [ ] **Step 7: Commit (only if asked, sidecar repo)** — `feat(vault-bridge): container + runbook`

---

### Task 15: Deploy + end-to-end (with the user)

- [ ] **Step 1:** User completes README §1–§3 on `srv1176248` (accounts, groups, secrets). Claude never receives master passwords or API secrets.
- [ ] **Step 2:** Deploy + proxy route; `curl /health` → all three `unlocked`.
- [ ] **Step 3:** Set `VAULT_BRIDGE_URL`, `VAULT_BRIDGE_TOKEN`, `VAULT_BRIDGE_AGENCY_TOKEN`, `VAULTWARDEN_WEB_URL` in local `.env`; restart `npm run dev`.
- [ ] **Step 4:** On a test client project: add a credential row with a password → appears in `Clients/<name>` in Vaultwarden with Team + Client Reader access; row shows 🔒; Reveal works for team + that client's CLIENT user; `VaultAudit` rows exist.
- [ ] **Step 5:** Tools → Vault: MEMBER reveals a Tools item, can't reveal a Company item; an item added directly in Vaultwarden shows up; nothing from `Agency/Restricted` appears.
- [ ] **Step 6:** Create a new client on the Clients page → its collection appears within a minute.
- [ ] **Step 7:** With the user's go-ahead: **Move all to vault** once; spot-check 3 clients; confirm `countLegacyPasswords()` → 0 (skipped projects without a linked client are listed for manual linking).
- [ ] **Step 8:** Set the same env on Railway after the user approves pushing.
