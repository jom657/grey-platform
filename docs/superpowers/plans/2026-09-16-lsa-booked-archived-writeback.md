# LSA Booked/Archived Write-back Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a MagnetOS operator push **Mark Booked** / **Archive** into the real LSA provider dashboard from a lead, review-first, without risking the primary manager account.

**Architecture:** MagnetOS holds a per-client feature flag + per-lead sync state and calls a sidecar endpoint over Bearer auth; the sidecar (separate repo) drives the LSA dashboard with headless Playwright as a dedicated bot Google account. This plan builds and tests the **MagnetOS side only**, with the sidecar HTTP call mocked. Review-first: every push is a human click; calls additionally get an auto-suggest pre-flag (WON→Booked, SPAM→Archive).

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript (strict), Prisma 7 + PostgreSQL, Jest, existing sidecar env (`CLAUDE_SIDECAR_URL` / `CLAUDE_SIDECAR_TOKEN`).

## Global Constraints

- TypeScript strict; path alias `@/*` → `src/*`.
- Prisma migrations on the shared VPS DB via: `npx prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script` → hand-write `migration.sql` → `npx prisma migrate deploy` → `npx prisma generate`. Additive only.
- Verify with `npx tsc --noEmit`, `npx jest src/lib/lsa`, `npm run lint`.
- Commit prefixes: `feat:`, `feat(lsa):`, `test:`, `chore:`. End every commit message with:
  `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`
- **Never push** to origin; local commits only. Work on `feat/lsa-tools-polish`.
- Sidecar contract (both sides agree on this):
  - `POST ${CLAUDE_SIDECAR_URL}/lsa/lead-status`, header `Authorization: Bearer ${CLAUDE_SIDECAR_TOKEN}`.
  - Body: `{ lsaCustomerId: string, googleLeadId: string, action: "BOOKED" | "ARCHIVE" }`.
  - Success: HTTP 200 `{ ok: true }`.
  - Failure: `{ ok: false, code, error }` with `code` ∈ `SESSION_EXPIRED | LEAD_NOT_FOUND | ACCESS_DENIED | UI_CHANGED | RATE_LIMITED | UNKNOWN`.
- Actions never corrupt the MagnetOS-internal lead status on failure.

## File Structure

- `prisma/schema.prisma` — add sync fields to `LsaLead`, `portalSyncEnabled` to `LsaAutomationConfig`.
- `src/lib/lsa/portal-sync.ts` (new) — sidecar HTTP client (`pushLeadStatusToPortal`) + orchestration (`syncLeadStatus`) + types.
- `src/lib/lsa/__tests__/portal-sync.test.ts` (new) — unit tests (fetch + prisma mocked).
- `src/actions/lsa-automation.ts` — new action `pushLeadStatusToGoogle`; add `portalSyncEnabled` to config schema/upsert; expose sync fields + `portalSyncEnabled` on `LsaLeadDetail`.
- `src/components/tools/lsa/LeadDetailView.tsx` — wire buttons to push, sync-status line, call suggestion badges.
- `src/components/tools/lsa/LsaAutomationView.tsx` — `portalSyncEnabled` toggle in config dialog.

---

### Task 1: Data model + migration

**Files:**
- Modify: `prisma/schema.prisma` (models `LsaLead`, `LsaAutomationConfig`)
- Create: `prisma/migrations/20260916170000_lsa_portal_sync/migration.sql`

**Interfaces:**
- Produces: `LsaLead.googleStatusSyncState` (String, default `"NONE"`), `LsaLead.googleStatusSyncAction` (String?), `LsaLead.googleStatusSyncedAt` (DateTime?), `LsaLead.googleStatusSyncError` (String?), `LsaAutomationConfig.portalSyncEnabled` (Boolean, default false).

- [ ] **Step 1: Add fields to `LsaLead`**

In `model LsaLead`, after the existing `callCategory` field, add:

```prisma
  googleStatusSyncState  String    @default("NONE") // NONE | PENDING | SYNCED | FAILED
  googleStatusSyncAction String?   // BOOKED | ARCHIVE — last action pushed
  googleStatusSyncedAt   DateTime? // when the portal push last succeeded
  googleStatusSyncError  String?   @db.Text // last failure reason (for Retry)
```

- [ ] **Step 2: Add the flag to `LsaAutomationConfig`**

In `model LsaAutomationConfig`, after `weeklyReportEnabled`, add:

```prisma
  portalSyncEnabled  Boolean  @default(false) // push Booked/Archive to the LSA dashboard (pilot)
```

- [ ] **Step 3: Generate the migration SQL**

Run: `npx prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script`
Copy its output into `prisma/migrations/20260916170000_lsa_portal_sync/migration.sql`. Expected SQL (verify it matches):

```sql
-- AlterTable
ALTER TABLE "LsaLead" ADD COLUMN     "googleStatusSyncState" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "googleStatusSyncAction" TEXT,
ADD COLUMN     "googleStatusSyncedAt" TIMESTAMP(3),
ADD COLUMN     "googleStatusSyncError" TEXT;
-- AlterTable
ALTER TABLE "LsaAutomationConfig" ADD COLUMN     "portalSyncEnabled" BOOLEAN NOT NULL DEFAULT false;
```

- [ ] **Step 4: Apply + regenerate**

Run: `npx prisma migrate deploy && npx prisma generate`
Expected: migration applied, client regenerated, no errors.

- [ ] **Step 5: Verify types compile**

Run: `npx tsc --noEmit`
Expected: PASS (no references yet, just confirms schema/client are valid).

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20260916170000_lsa_portal_sync
git commit -m "feat(lsa): schema for Booked/Archive portal sync state + per-client flag

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Sidecar HTTP client (`pushLeadStatusToPortal`)

**Files:**
- Create: `src/lib/lsa/portal-sync.ts`
- Test: `src/lib/lsa/__tests__/portal-sync.test.ts`

**Interfaces:**
- Produces:
  - `type PortalAction = "BOOKED" | "ARCHIVE"`
  - `type PortalSyncErrorCode = "SESSION_EXPIRED" | "LEAD_NOT_FOUND" | "ACCESS_DENIED" | "UI_CHANGED" | "RATE_LIMITED" | "NOT_CONFIGURED" | "UNKNOWN"`
  - `type PortalSyncResult = { ok: true } | { ok: false; code: PortalSyncErrorCode; error: string }`
  - `pushLeadStatusToPortal(params: { lsaCustomerId: string; googleLeadId: string; action: PortalAction }): Promise<PortalSyncResult>`

- [ ] **Step 1: Write the failing tests**

Create `src/lib/lsa/__tests__/portal-sync.test.ts`:

```ts
import { pushLeadStatusToPortal } from "@/lib/lsa/portal-sync";

const OLD_ENV = process.env;
beforeEach(() => {
  jest.resetAllMocks();
  process.env = { ...OLD_ENV, CLAUDE_SIDECAR_URL: "https://sidecar.test", CLAUDE_SIDECAR_TOKEN: "tok" };
  global.fetch = jest.fn();
});
afterAll(() => { process.env = OLD_ENV; });

const params = { lsaCustomerId: "111", googleLeadId: "L1", action: "BOOKED" as const };

it("returns NOT_CONFIGURED when sidecar env is missing", async () => {
  delete process.env.CLAUDE_SIDECAR_URL;
  const r = await pushLeadStatusToPortal(params);
  expect(r).toEqual({ ok: false, code: "NOT_CONFIGURED", error: expect.any(String) });
  expect(global.fetch).not.toHaveBeenCalled();
});

it("POSTs to the sidecar with bearer auth and returns ok on 200", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  const r = await pushLeadStatusToPortal(params);
  expect(r).toEqual({ ok: true });
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toBe("https://sidecar.test/lsa/lead-status");
  expect(init.headers.Authorization).toBe("Bearer tok");
  expect(JSON.parse(init.body)).toEqual(params);
});

it("maps a typed error body to the same code", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({
    ok: false,
    json: async () => ({ ok: false, code: "ACCESS_DENIED", error: "bot not granted" }),
  });
  const r = await pushLeadStatusToPortal(params);
  expect(r).toEqual({ ok: false, code: "ACCESS_DENIED", error: "bot not granted" });
});

it("returns UNKNOWN when the response is not JSON / has no code", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: false, json: async () => { throw new Error("no json"); } });
  const r = await pushLeadStatusToPortal(params);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.code).toBe("UNKNOWN");
});

it("returns UNKNOWN when fetch throws", async () => {
  (global.fetch as jest.Mock).mockRejectedValue(new Error("network"));
  const r = await pushLeadStatusToPortal(params);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.code).toBe("UNKNOWN");
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx jest src/lib/lsa/__tests__/portal-sync.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `pushLeadStatusToPortal`**

Create `src/lib/lsa/portal-sync.ts`:

```ts
export type PortalAction = "BOOKED" | "ARCHIVE";

export type PortalSyncErrorCode =
  | "SESSION_EXPIRED"
  | "LEAD_NOT_FOUND"
  | "ACCESS_DENIED"
  | "UI_CHANGED"
  | "RATE_LIMITED"
  | "NOT_CONFIGURED"
  | "UNKNOWN";

export type PortalSyncResult =
  | { ok: true }
  | { ok: false; code: PortalSyncErrorCode; error: string };

const KNOWN_CODES: PortalSyncErrorCode[] = [
  "SESSION_EXPIRED",
  "LEAD_NOT_FOUND",
  "ACCESS_DENIED",
  "UI_CHANGED",
  "RATE_LIMITED",
  "UNKNOWN",
];

/**
 * Ask the sidecar to push Mark Booked / Archive into the LSA provider dashboard.
 * The sidecar owns the bot Google session; MagnetOS only calls it over Bearer.
 * Never throws — always resolves to a typed result.
 */
export async function pushLeadStatusToPortal(params: {
  lsaCustomerId: string;
  googleLeadId: string;
  action: PortalAction;
}): Promise<PortalSyncResult> {
  const base = process.env.CLAUDE_SIDECAR_URL;
  const token = process.env.CLAUDE_SIDECAR_TOKEN;
  if (!base || !token) {
    return { ok: false, code: "NOT_CONFIGURED", error: "Sidecar URL/token not configured" };
  }
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/lsa/lead-status`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const b = (body ?? {}) as { ok?: boolean; code?: string; error?: string };
    if (res.ok && b.ok) return { ok: true };
    const code = KNOWN_CODES.includes(b.code as PortalSyncErrorCode)
      ? (b.code as PortalSyncErrorCode)
      : "UNKNOWN";
    return { ok: false, code, error: b.error ?? `Sidecar returned ${res.status}` };
  } catch (err) {
    return { ok: false, code: "UNKNOWN", error: err instanceof Error ? err.message : "Request failed" };
  }
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `npx jest src/lib/lsa/__tests__/portal-sync.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/lsa/portal-sync.ts src/lib/lsa/__tests__/portal-sync.test.ts
git commit -m "feat(lsa): sidecar client for portal Booked/Archive push

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 3: Orchestration (`syncLeadStatus`) — state + idempotency

**Files:**
- Modify: `src/lib/lsa/portal-sync.ts`
- Test: `src/lib/lsa/__tests__/portal-sync.test.ts`

**Interfaces:**
- Consumes: `pushLeadStatusToPortal` (Task 2), Prisma `lsaLead`, `lsaAutomationConfig`.
- Produces: `syncLeadStatus(lsaCustomerId: string, leadId: string, action: PortalAction): Promise<PortalSyncResult>` — loads the lead, verifies ownership + `portalSyncEnabled`, is idempotent on an already-`SYNCED` action, sets the internal status (BOOKED/ARCHIVED) + sync state, and pushes to the portal.

- [ ] **Step 1: Add the failing tests**

Append to `src/lib/lsa/__tests__/portal-sync.test.ts` (add the prisma + push mocks at the top of the file — see the mock block below, place it above the existing `beforeEach`):

```ts
import { syncLeadStatus, pushLeadStatusToPortal as _push } from "@/lib/lsa/portal-sync";
import prisma from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    lsaLead: { findUnique: jest.fn(), update: jest.fn() },
    lsaAutomationConfig: { findUnique: jest.fn() },
  },
}));

const p = prisma as unknown as {
  lsaLead: { findUnique: jest.Mock; update: jest.Mock };
  lsaAutomationConfig: { findUnique: jest.Mock };
};

describe("syncLeadStatus", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, CLAUDE_SIDECAR_URL: "https://sidecar.test", CLAUDE_SIDECAR_TOKEN: "tok" };
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    p.lsaLead.findUnique.mockReset();
    p.lsaLead.update.mockReset().mockResolvedValue({});
    p.lsaAutomationConfig.findUnique.mockReset().mockResolvedValue({ portalSyncEnabled: true });
  });

  it("rejects a lead that isn't the customer's", async () => {
    p.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "999", googleLeadId: "L1" });
    const r = await syncLeadStatus("111", "l1", "BOOKED");
    expect(r).toEqual({ ok: false, code: "LEAD_NOT_FOUND", error: expect.any(String) });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("no-ops (ok) when portal sync is disabled for the client", async () => {
    p.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "111", googleLeadId: "L1" });
    p.lsaAutomationConfig.findUnique.mockResolvedValue({ portalSyncEnabled: false });
    const r = await syncLeadStatus("111", "l1", "BOOKED");
    expect(r).toEqual({ ok: false, code: "ACCESS_DENIED", error: expect.any(String) });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("is idempotent — already SYNCED for the same action returns ok without pushing", async () => {
    p.lsaLead.findUnique.mockResolvedValue({
      id: "l1", lsaCustomerId: "111", googleLeadId: "L1",
      googleStatusSyncState: "SYNCED", googleStatusSyncAction: "BOOKED",
    });
    const r = await syncLeadStatus("111", "l1", "BOOKED");
    expect(r).toEqual({ ok: true });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("on success sets internal status + SYNCED", async () => {
    p.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "111", googleLeadId: "L1", googleStatusSyncState: "NONE" });
    const r = await syncLeadStatus("111", "l1", "BOOKED");
    expect(r).toEqual({ ok: true });
    const last = p.lsaLead.update.mock.calls.at(-1)![0];
    expect(last.data.googleStatusSyncState).toBe("SYNCED");
    expect(last.data.status).toBe("BOOKED");
    expect(last.data.googleStatusSyncedAt).toBeInstanceOf(Date);
  });

  it("on portal failure sets FAILED + error, preserves nothing destructive", async () => {
    p.lsaLead.findUnique.mockResolvedValue({ id: "l1", lsaCustomerId: "111", googleLeadId: "L1", googleStatusSyncState: "NONE" });
    (global.fetch as jest.Mock).mockResolvedValue({ ok: false, json: async () => ({ ok: false, code: "SESSION_EXPIRED", error: "expired" }) });
    const r = await syncLeadStatus("111", "l1", "ARCHIVE");
    expect(r).toEqual({ ok: false, code: "SESSION_EXPIRED", error: "expired" });
    const last = p.lsaLead.update.mock.calls.at(-1)![0];
    expect(last.data.googleStatusSyncState).toBe("FAILED");
    expect(last.data.googleStatusSyncError).toBe("expired");
  });
});
```

- [ ] **Step 2: Run to verify the new tests fail**

Run: `npx jest src/lib/lsa/__tests__/portal-sync.test.ts`
Expected: FAIL (`syncLeadStatus` not exported).

- [ ] **Step 3: Implement `syncLeadStatus`**

Append to `src/lib/lsa/portal-sync.ts`:

```ts
import prisma from "@/lib/prisma";
import { LsaLeadStatus } from "@prisma/client";

const ACTION_TO_STATUS: Record<PortalAction, LsaLeadStatus> = {
  BOOKED: LsaLeadStatus.BOOKED,
  ARCHIVE: LsaLeadStatus.ARCHIVED,
};

/**
 * Push one lead's Booked/Archive to the portal and record the outcome.
 * - Verifies the lead belongs to the customer and the client has portalSyncEnabled.
 * - Idempotent: an already-SYNCED matching action returns ok without re-pushing.
 * - Sets the MagnetOS-internal status too, so Booked/Archived stays consistent.
 * - On failure records FAILED + the error; never throws.
 */
export async function syncLeadStatus(
  lsaCustomerId: string,
  leadId: string,
  action: PortalAction
): Promise<PortalSyncResult> {
  const lead = await prisma.lsaLead.findUnique({ where: { id: leadId } });
  if (!lead || lead.lsaCustomerId !== lsaCustomerId) {
    return { ok: false, code: "LEAD_NOT_FOUND", error: "Lead not found for this account" };
  }
  const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  if (!cfg?.portalSyncEnabled) {
    return { ok: false, code: "ACCESS_DENIED", error: "Google sync is not enabled for this client" };
  }
  if (lead.googleStatusSyncState === "SYNCED" && lead.googleStatusSyncAction === action) {
    return { ok: true };
  }

  await prisma.lsaLead.update({
    where: { id: leadId },
    data: { googleStatusSyncState: "PENDING", googleStatusSyncAction: action, googleStatusSyncError: null },
  });

  const res = await pushLeadStatusToPortal({ lsaCustomerId, googleLeadId: lead.googleLeadId, action });

  if (res.ok) {
    await prisma.lsaLead.update({
      where: { id: leadId },
      data: {
        status: ACTION_TO_STATUS[action],
        googleStatusSyncState: "SYNCED",
        googleStatusSyncedAt: new Date(),
        googleStatusSyncError: null,
      },
    });
  } else {
    await prisma.lsaLead.update({
      where: { id: leadId },
      data: { googleStatusSyncState: "FAILED", googleStatusSyncError: res.error },
    });
  }
  return res;
}
```

- [ ] **Step 4: Run to verify all pass**

Run: `npx jest src/lib/lsa/__tests__/portal-sync.test.ts`
Expected: PASS (10 tests total).

- [ ] **Step 5: Commit**

```bash
git add src/lib/lsa/portal-sync.ts src/lib/lsa/__tests__/portal-sync.test.ts
git commit -m "feat(lsa): syncLeadStatus orchestration — state, idempotency, internal status

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 4: Server action + config flag + DTO exposure

**Files:**
- Modify: `src/actions/lsa-automation.ts`

**Interfaces:**
- Consumes: `syncLeadStatus` (Task 3), `requireActiveLsaClient` (existing), `PortalAction` (Task 2).
- Produces:
  - `pushLeadStatusToGoogle(lsaCustomerId: string, leadId: string, action: PortalAction): Promise<{ ok: true } | { error: string }>`
  - `configSchema` accepts `portalSyncEnabled?: boolean`; upsert persists it (create + update, default false).
  - `LsaLeadDetail` gains `googleStatusSyncState: string`, `googleStatusSyncAction: string | null`, `googleStatusSyncError: string | null`, `portalSyncEnabled: boolean`.

- [ ] **Step 1: Import + config schema**

Add import near the other lsa lib imports:

```ts
import { syncLeadStatus, type PortalAction } from "@/lib/lsa/portal-sync";
```

In `configSchema` (after `weeklyReportEnabled`), add:

```ts
  portalSyncEnabled: z.boolean().optional(),
```

In the upsert `create` and `update` blocks (after `weeklyReportEnabled`), add to each:

```ts
      portalSyncEnabled: d.portalSyncEnabled ?? false,
```

- [ ] **Step 2: Expose sync fields on `LsaLeadDetail`**

In the `LsaLeadDetail` type add:

```ts
  googleStatusSyncState: string;
  googleStatusSyncAction: string | null;
  googleStatusSyncError: string | null;
  portalSyncEnabled: boolean;
```

In `getClientLsaLeadDetail`, after loading the lead, also load the config flag (near the top, after the ownership check):

```ts
  const cfg = await prisma.lsaAutomationConfig.findUnique({
    where: { lsaCustomerId },
    select: { portalSyncEnabled: true },
  });
```

In the returned object add:

```ts
    googleStatusSyncState: lead.googleStatusSyncState,
    googleStatusSyncAction: lead.googleStatusSyncAction,
    googleStatusSyncError: lead.googleStatusSyncError,
    portalSyncEnabled: cfg?.portalSyncEnabled ?? false,
```

- [ ] **Step 3: Add the action**

Add near `archiveClientLsaCall`:

```ts
/**
 * Push a lead's Booked/Archive into the LSA provider dashboard (via the sidecar).
 * Review-first: only ever called from an operator click. Sets the internal status
 * too. Returns a friendly error string on any failure.
 */
export async function pushLeadStatusToGoogle(
  lsaCustomerId: string,
  leadId: string,
  action: PortalAction
): Promise<{ ok: true } | { error: string }> {
  await requireActiveLsaClient(lsaCustomerId);
  const res = await syncLeadStatus(lsaCustomerId, leadId, action);
  revalidatePath(TOOLS_PATH);
  if (!res.ok) return { error: `Google sync failed (${res.code}): ${res.error}` };
  return { ok: true };
}
```

- [ ] **Step 4: Verify compile + existing tests**

Run: `npx tsc --noEmit && npx jest src/lib/lsa`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/actions/lsa-automation.ts
git commit -m "feat(lsa): pushLeadStatusToGoogle action + portalSyncEnabled config + detail DTO

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 5: Lead detail UI — push buttons, sync status, call suggestions

**Files:**
- Modify: `src/components/tools/lsa/LeadDetailView.tsx`

**Interfaces:**
- Consumes: `pushLeadStatusToGoogle` (Task 4), detail fields `googleStatusSyncState`, `googleStatusSyncError`, `portalSyncEnabled`, existing `detail.callCategory`, existing `run(...)` transition helper, existing `markClientLsaLead`.

- [ ] **Step 1: Import the action**

Add `pushLeadStatusToGoogle` to the existing `@/actions/lsa-automation` import.

- [ ] **Step 2: Wire the Manage buttons to push when enabled**

Where the "Mark booked" / "Archive" buttons call `markClientLsaLead(lsaCustomerId, leadId, "BOOKED"|"ARCHIVED")`, change their handlers so that when `detail.portalSyncEnabled` is true they call the push action instead (which sets internal status too), else keep the existing internal-only call:

```tsx
onClick={() =>
  detail.portalSyncEnabled
    ? run(() => pushLeadStatusToGoogle(lsaCustomerId, detail.id, "BOOKED"), "Marked booked in Google")
    : run(() => markClientLsaLead(lsaCustomerId, detail.id, "BOOKED"), "Marked booked")
}
```

Apply the mirror for Archive (`"ARCHIVE"` action / `"ARCHIVED"` status).

- [ ] **Step 3: Add a sync-status line under the Manage buttons**

Only when `detail.portalSyncEnabled`:

```tsx
{detail.portalSyncEnabled && detail.googleStatusSyncState !== "NONE" && (
  <p className="mt-2 text-[11px]">
    {detail.googleStatusSyncState === "SYNCED" && (
      <span className="text-emerald-600 dark:text-emerald-400">Synced to Google ✓</span>
    )}
    {detail.googleStatusSyncState === "PENDING" && (
      <span className="text-muted-foreground">Syncing to Google…</span>
    )}
    {detail.googleStatusSyncState === "FAILED" && (
      <span className="text-destructive">
        Google sync failed{detail.googleStatusSyncError ? ` — ${detail.googleStatusSyncError}` : ""}
      </span>
    )}
  </p>
)}
```

(Retry = clicking the same Mark booked / Archive button again — it's idempotent.)

- [ ] **Step 4: Add call-only suggestion badge**

For call leads with an outcome, above the Manage buttons, show a review-first suggestion when enabled:

```tsx
{detail.portalSyncEnabled && detail.leadType === "PHONE_CALL" && detail.googleStatusSyncState !== "SYNCED" && (detail.callCategory === "WON" || detail.callCategory === "SPAM") && (
  <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2">
    <span className="text-[12px]">
      AI suggests: <strong>{detail.callCategory === "WON" ? "Mark Booked" : "Archive"}</strong>
    </span>
    <Button
      size="sm"
      className="h-7"
      disabled={pending}
      onClick={() =>
        run(
          () => pushLeadStatusToGoogle(lsaCustomerId, detail.id, detail.callCategory === "WON" ? "BOOKED" : "ARCHIVE"),
          detail.callCategory === "WON" ? "Marked booked in Google" : "Archived in Google"
        )
      }
    >
      Confirm
    </Button>
  </div>
)}
```

- [ ] **Step 5: Verify build + lint**

Run: `npx tsc --noEmit && npx eslint src/components/tools/lsa/LeadDetailView.tsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/tools/lsa/LeadDetailView.tsx
git commit -m "feat(lsa): lead detail — push Booked/Archive to Google + call suggestions + sync status

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 6: Config toggle in the automation dialog

**Files:**
- Modify: `src/components/tools/lsa/LsaAutomationView.tsx`

**Interfaces:**
- Consumes: `LsaConfigInput.portalSyncEnabled` (Task 4), existing config load/save pattern.

- [ ] **Step 1: Add state**

Near the other config state (after `weeklyReportEnabled`):

```tsx
  const [portalSyncEnabled, setPortalSyncEnabled] = useState(false);
```

- [ ] **Step 2: Load it**

In the `getLsaConfig` effect, after `setWeeklyReportEnabled(...)`:

```tsx
        setPortalSyncEnabled(cfg.portalSyncEnabled ?? false);
```

- [ ] **Step 3: Persist it**

In the `save()` `input` object (after `weeklyReportEnabled`):

```tsx
      portalSyncEnabled,
```

- [ ] **Step 4: Add the toggle UI**

In the Notifications tab (or a small "Google sync" block after the weekly report section):

```tsx
<section className="space-y-3">
  <SectionEyebrow icon={Zap}>Google dashboard sync (pilot)</SectionEyebrow>
  <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
    <div>
      <p className="text-[13px] font-medium">Push Booked / Archive to Google</p>
      <p className="text-[11px] text-muted-foreground">
        Marks leads Booked/Archived in the LSA dashboard. Requires the automation
        account to be granted access to this client&apos;s LSA account.
      </p>
    </div>
    <Switch checked={portalSyncEnabled} onCheckedChange={setPortalSyncEnabled} />
  </div>
</section>
```

- [ ] **Step 5: Verify build + lint**

Run: `npx tsc --noEmit && npx eslint src/components/tools/lsa/LsaAutomationView.tsx`
Expected: PASS.

- [ ] **Step 6: Full verification**

Run: `npx jest src/lib/lsa && npx tsc --noEmit && npm run lint`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/components/tools/lsa/LsaAutomationView.tsx
git commit -m "feat(lsa): per-client Google dashboard sync toggle (pilot flag)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Phase 2 — Guided in-app bot login (build ALONGSIDE the sidecar, not yet executed)

These MagnetOS tasks are a thin front-end over sidecar login endpoints that don't
exist yet, so they are **deferred until the sidecar login machinery is built**.
Documented here so the design is locked. Do not execute in the Phase-1 pass.

**Sidecar contract (must exist first, separate repo):**
- `POST ${CLAUDE_SIDECAR_URL}/lsa/login/start` (Bearer) body `{ lsaCustomerId? }` →
  `{ ok: true, viewerUrl: string, sessionId: string }` (one-time, short-lived,
  token-gated noVNC URL). Launches headed Chromium (xvfb) + x11vnc + noVNC on the
  bot's persistent profile at the Google/LSA login page.
- `GET ${CLAUDE_SIDECAR_URL}/lsa/login/status?sessionId=...` (Bearer) →
  `{ state: "AWAITING_LOGIN" | "CONNECTED" | "EXPIRED" | "ERROR", error?: string }`.
- Sidecar detects login success (dashboard reachable), persists the profile, tears
  down the noVNC exposure.

### Task 7: Bot session status (lib + action)
- **Files:** `src/lib/lsa/portal-sync.ts` (add `getBotLoginStatus()` / `startBotLogin()` sidecar calls, mirroring `pushLeadStatusToPortal`), `src/actions/lsa-automation.ts` (`getLsaBotStatus()`, `startLsaBotLogin()` — admin-guarded, return the viewer URL / status). Tests: `portal-sync.test.ts` (fetch mocked — success, NOT_CONFIGURED, error mapping).
- **Deliverable:** MagnetOS can ask the sidecar to start a login session and poll status, fully unit-tested with fetch mocked.

### Task 8: "Connect / Re-login LSA bot" UI
- **Files:** a new **LSA bot settings** surface (e.g. a section on `/tools/lsa` or a small dialog): a status indicator (Connected ✓ / Expired / Never), a **Connect bot** button that calls `startLsaBotLogin()` and renders the returned `viewerUrl` in an **iframe panel**, and `useEffect` polling of `getLsaBotStatus()` until `CONNECTED`, then closes the panel and shows ✓.
- **Deliverable:** click → embedded login screen → complete 2FA → status flips to Connected. (Validated live once the sidecar exists.)

### Task 9: Wire re-login prompts
- **Files:** `src/components/tools/lsa/LeadDetailView.tsx` — when a push fails with a session error (`googleStatusSyncError` mentions session), show a **"Re-login the bot"** link that opens the Task-8 flow.
- **Deliverable:** the `SESSION_EXPIRED` maintenance loop is a one-click in-app re-seed.

## External prerequisites (NOT MagnetOS tasks — required for the live pilot)

These block the end-to-end pilot but not the MagnetOS build above (which is tested with the sidecar mocked):

1. **Bot account + access:** create a dedicated automation Google account; grant it Standard/Admin on the pilot client (Founders Roofing) via the LSA **Account Access** tab. Verify the May-2026 access bug doesn't block it.
2. **Reconnaissance:** capture the live **Mark Booked** + **Archive** dashboard flow (navigation, dialog, selectors) — by the user or an authorized browser session.
3. **Sidecar Playwright service** (`magnetos-claude-sidecar` repo): (a) `POST /lsa/lead-status` per the contract in Global Constraints — load the bot profile, open the client's dashboard, locate the lead, click the action, return `{ ok }` or a typed error, rate-limited + jittered; (b) the **guided-login machinery** — headed Chromium (xvfb) + x11vnc + noVNC/websockify + `POST /lsa/login/start` / `GET /lsa/login/status` per Phase 2, with success detection + profile persistence + auto-teardown. Use a **persistent profile** (`user-data-dir`), seed the login on the VPS (same IP), keep the session warm.
4. **Pilot:** enable `portalSyncEnabled` for Founders Roofing only; verify a Booked push lands in the real dashboard.

## Self-Review

- **Spec coverage:** manual Booked/Archive all leads (Tasks 4–5) ✓; review-first call suggestions WON→Booked/SPAM→Archive (Task 5) ✓; messages manual-only (Task 5 buttons, no suggestion) ✓; dedicated-account/auth + sidecar contract (Global Constraints + prerequisites) ✓; per-client flag + pilot (Tasks 1,4,6 + prerequisites) ✓; sync state + error/retry (Tasks 1,3,5) ✓; idempotency (Task 3) ✓. Deferred items (autofill, message classifier, full-auto, bulk) correctly absent.
- **Placeholder scan:** none — every step has concrete code/commands.
- **Type consistency:** `PortalAction`/`PortalSyncResult`/`PortalSyncErrorCode` defined in Task 2, reused in Tasks 3–5; `syncLeadStatus` signature matches its use in Task 4; action values `"BOOKED"|"ARCHIVE"` consistent, mapped to `LsaLeadStatus.BOOKED|ARCHIVED` in Task 3.
