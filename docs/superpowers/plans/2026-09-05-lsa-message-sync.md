# LSA Message Sync + Tools Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sync every active client's LSA message leads + conversations into the DB on a schedule (independent of auto-reply), browse them per client in a read-only viewer on `/tools/lsa`, and refactor the auto-reply engine to a unified ingestion + claim-based reply pass.

**Architecture:** One read-only ingestion function (`syncClientLeads`) becomes the single writer of lead rows + inbound messages for all active clients. The old `tickLsaPoller` (which coupled pulling with replying, keyed on row-existence) splits into `tickLsaSync` (ingestion for view-only clients) + `tickLsaReply` (cheap send pass for enabled clients, guarded by a new `firstAutoReplyAt` claim). A reusable read-only inbox component renders the DB data on the Tools page.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript (strict), Prisma 7 + PostgreSQL, node-cron, `@anthropic-ai/sdk` (Haiku), Jest + ts-jest, shadcn/ui + Tailwind v4.

## Global Constraints

- Builds on branch `feat/lsa-auto-reply` (already checked out). Commit per task; never push without approval.
- Prisma client import: `import prisma from "@/lib/prisma"`; enums/types from `@prisma/client`. Migrations: `npx prisma migrate dev --name <snake_case>` (uses `SHADOW_DATABASE_URL`). Schema edits ship with a committed migration.
- **Active client = `client_status !== false`** (magnet `clients.client_status` is a nullable boolean; the existing convention in `src/actions/analytics.ts`). SQL guard: `client_status IS DISTINCT FROM false`.
- **Ingestion (`syncClientLeads`) is read-only — never calls `appendLeadConversation` / `provideLeadFeedback`.** Only `tickLsaReply` + `tickLsaFollowups` + manual sends write to Google.
- Inbound (consumer) messages are recorded ONLY by the sync, deduped by `googleConversationId`. Outbound (AUTO_REPLY/FOLLOWUP/MANUAL) recorded locally by the sender. The sync never records advertiser echoes.
- Lead state NEW↔RESPONDED is owned by the sync; BOOKED/ARCHIVED are set only by humans and never overwritten by the sync.
- MESSAGE leads only. Enums `LsaLeadStatus`/`LsaMessageDirection`/`LsaMessageSource` from `@prisma/client`.
- Auto-reply claim: `updateMany({ where: { id, firstAutoReplyAt: null, status: "NEW" }, data: { firstAutoReplyAt: now } })`, send only when `count === 1` (no double customer send).
- Admin viewer actions gate on `requireAdminOrManager()` + an active-client check; cancelled clients are rejected/hidden.
- Single-Railway-instance cron assumption (documented caveat).
- Tests: `src/**/__tests__/**/*.test.ts` (ts-jest, `@/` mapper). Run one file with `npx jest <path>`.
- Theming: semantic tokens only (no `rgba(255,255,255,...)`, no hardcoded hex); light + dark safe; reuse `src/components/lsa/lsa-ui.tsx` primitives. LSA accent = emerald.

---

## File Structure

**Create:**
- `src/lib/lsa/sync.ts` — `syncClientLeads`, `listActiveLsaCustomerIds`, `classifyLatestConsumerMessage` (moved here), pure helpers (`isActiveClient`, `needsConversationFetch`, `needsFirstReply`).
- `src/lib/lsa/__tests__/sync.test.ts`
- `src/components/lsa/LsaInboxView.tsx` — reusable read-only two-pane inbox.

**Modify:**
- `prisma/schema.prisma` — `LsaLead.firstAutoReplyAt`, `LsaLead.lastSyncedAt`, `@@unique([googleConversationId])` on `LsaMessage` (+ migration).
- `src/lib/lsa/scheduler.ts` — remove `tickLsaPoller` + its `classifyLatestConsumerMessage` (moved to sync.ts); add `tickLsaReply`; keep `tickLsaFollowups`.
- `src/lib/lsa/__tests__/scheduler.test.ts` — repoint the classifier import to `@/lib/lsa/sync`.
- `src/lib/scheduler.ts` — replace the poller cron with `tickLsaSync` + `tickLsaReply`.
- `src/actions/lsa-automation.ts` — active-only filter in `listLsaAccounts`; add `listClientLsaLeads`, `getClientLsaLeadThread`, `refreshClientLsaLeads`, `requireActiveLsaClient`.
- `src/components/tools/lsa/LsaAutomationView.tsx` — "View messages" opens `LsaInboxView` in a dialog.
- `CLAUDE.md` — update the LSA Auto-Reply section.

---

## Task 1: Schema — sync/claim columns + message dedupe

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<ts>_lsa_message_sync/migration.sql` (generated)

**Interfaces:**
- Produces: `LsaLead.firstAutoReplyAt DateTime?`, `LsaLead.lastSyncedAt DateTime?`, unique index on `LsaMessage.googleConversationId`.

- [ ] **Step 1: Add the columns + unique index**

In `prisma/schema.prisma`, inside `model LsaLead`, add after `sequenceComplete`:

```prisma
  firstAutoReplyAt  DateTime?
  lastSyncedAt      DateTime?
```

In `model LsaMessage`, add at the bottom (with the other `@@index` lines):

```prisma
  @@unique([googleConversationId])
```

- [ ] **Step 2: Create + apply the migration**

Run: `npx prisma migrate dev --name lsa_message_sync`
Expected: a new migration adding two nullable columns to `LsaLead` and a unique index on `LsaMessage.googleConversationId`; client regenerates. If Prisma prompts to RESET, STOP and report BLOCKED (shared prod DB).

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(lsa): sync + auto-reply-claim columns, message dedupe index

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 2: Sync engine (`sync.ts`) — pure helpers + `syncClientLeads`

**Files:**
- Create: `src/lib/lsa/sync.ts`
- Test: `src/lib/lsa/__tests__/sync.test.ts`

**Interfaces:**
- Consumes: `@/lib/lsa/ads-api` (`isAdsReplyConfigured`, `searchLeads`, `searchLeadConversations`, `leadResourceName`), `@/lib/magnet/db` (`magnetQuery`, `isMagnetConfigured`), `@/lib/notifications/discord` (`notifyDiscord`), `prisma`, enums from `@prisma/client`, `ConversationEntry` from `./ads-types`.
- Produces:
  - `classifyLatestConsumerMessage(entries: ConversationEntry[]): { hasConsumerReplyAfterAdvertiser: boolean; latestConsumerText: string | null }` (moved from scheduler.ts).
  - `isActiveClient(clientStatus: boolean | null): boolean`
  - `needsConversationFetch(existing: { status: LsaLeadStatus; firstAutoReplyAt: Date | null; lastSyncedAt: Date | null } | null, now: Date, freshnessMs?: number): boolean`
  - `needsFirstReply(lead: { status: LsaLeadStatus; firstAutoReplyAt: Date | null }, hasAdvertiserMessage: boolean): boolean`
  - `type SyncedLead = { lead: LsaLead; conversationFetched: boolean; hasAdvertiserMessage: boolean; latestConsumerText: string | null }`
  - `listActiveLsaCustomerIds(): Promise<Set<string>>`
  - `syncClientLeads(lsaCustomerId: string): Promise<SyncedLead[]>`

- [ ] **Step 1: Write the failing test for the pure helpers**

`src/lib/lsa/__tests__/sync.test.ts`:

```ts
import {
  isActiveClient,
  needsConversationFetch,
  needsFirstReply,
  classifyLatestConsumerMessage,
} from "@/lib/lsa/sync";
import { LsaLeadStatus } from "@prisma/client";
import type { ConversationEntry } from "@/lib/lsa/ads-types";

describe("isActiveClient", () => {
  it("treats null and true as active, false as cancelled", () => {
    expect(isActiveClient(null)).toBe(true);
    expect(isActiveClient(true)).toBe(true);
    expect(isActiveClient(false)).toBe(false);
  });
});

describe("needsConversationFetch", () => {
  const now = new Date("2026-09-05T12:00:00Z");
  it("fetches for a brand-new lead (no row)", () => {
    expect(needsConversationFetch(null, now)).toBe(true);
  });
  it("never fetches terminal leads", () => {
    expect(
      needsConversationFetch(
        { status: LsaLeadStatus.BOOKED, firstAutoReplyAt: new Date(), lastSyncedAt: new Date() },
        now
      )
    ).toBe(false);
    expect(
      needsConversationFetch(
        { status: LsaLeadStatus.ARCHIVED, firstAutoReplyAt: null, lastSyncedAt: null },
        now
      )
    ).toBe(false);
  });
  it("always fetches un-replied NEW leads (fast path)", () => {
    expect(
      needsConversationFetch(
        {
          status: LsaLeadStatus.NEW,
          firstAutoReplyAt: null,
          lastSyncedAt: new Date("2026-09-05T11:59:00Z"),
        },
        now
      )
    ).toBe(true);
  });
  it("skips recently-synced replied leads within the freshness window", () => {
    expect(
      needsConversationFetch(
        {
          status: LsaLeadStatus.NEW,
          firstAutoReplyAt: new Date(),
          lastSyncedAt: new Date("2026-09-05T11:58:00Z"),
        },
        now,
        9 * 60_000
      )
    ).toBe(false);
  });
  it("re-fetches replied leads once past the freshness window", () => {
    expect(
      needsConversationFetch(
        {
          status: LsaLeadStatus.RESPONDED,
          firstAutoReplyAt: new Date(),
          lastSyncedAt: new Date("2026-09-05T11:40:00Z"),
        },
        now,
        9 * 60_000
      )
    ).toBe(true);
  });
});

describe("needsFirstReply", () => {
  it("is true only for un-replied NEW leads with no advertiser message", () => {
    expect(needsFirstReply({ status: LsaLeadStatus.NEW, firstAutoReplyAt: null }, false)).toBe(true);
    expect(needsFirstReply({ status: LsaLeadStatus.NEW, firstAutoReplyAt: null }, true)).toBe(false);
    expect(needsFirstReply({ status: LsaLeadStatus.NEW, firstAutoReplyAt: new Date() }, false)).toBe(false);
    expect(needsFirstReply({ status: LsaLeadStatus.RESPONDED, firstAutoReplyAt: null }, false)).toBe(false);
  });
});

describe("classifyLatestConsumerMessage", () => {
  function e(p: Partial<ConversationEntry>): ConversationEntry {
    return {
      googleConversationId: "x",
      leadResourceName: "r",
      channel: "MESSAGE",
      participantType: "CONSUMER",
      eventAt: "2026-09-05T10:00:00Z",
      text: "hi",
      ...p,
    };
  }
  it("detects a consumer reply after our advertiser message, order-independent", () => {
    const r = classifyLatestConsumerMessage([
      e({ participantType: "CONSUMER", eventAt: "2026-09-05T10:05:00Z", text: "Yes please" }),
      e({ participantType: "ADVERTISER", eventAt: "2026-09-05T10:01:00Z", text: "Hi!" }),
      e({ participantType: "CONSUMER", eventAt: "2026-09-05T10:00:00Z", text: "Do you fix leaks?" }),
    ]);
    expect(r.hasConsumerReplyAfterAdvertiser).toBe(true);
    expect(r.latestConsumerText).toBe("Yes please");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/lib/lsa/__tests__/sync.test.ts`
Expected: FAIL (module `@/lib/lsa/sync` not found).

- [ ] **Step 3: Implement `sync.ts`**

```ts
import prisma from "@/lib/prisma";
import {
  LsaLeadStatus,
  LsaMessageDirection,
  LsaMessageSource,
  Prisma,
  type LsaLead,
} from "@prisma/client";
import type { ConversationEntry } from "./ads-types";
import {
  isAdsReplyConfigured,
  searchLeads,
  searchLeadConversations,
  leadResourceName,
} from "./ads-api";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import { notifyDiscord } from "@/lib/notifications/discord";

const WINDOW_DAYS = 7;
const CONVO_CAP = 25; // max conversation fetches per client per sync (quota)
const FRESHNESS_MS = 9 * 60_000;

export function classifyLatestConsumerMessage(entries: ConversationEntry[]): {
  hasConsumerReplyAfterAdvertiser: boolean;
  latestConsumerText: string | null;
} {
  const sorted = [...entries].sort((a, b) => (a.eventAt ?? "").localeCompare(b.eventAt ?? ""));
  let lastAdvertiserAt: string | null = null;
  let latestConsumerText: string | null = null;
  let hasReplyAfter = false;
  for (const e of sorted) {
    if (e.participantType === "ADVERTISER") lastAdvertiserAt = e.eventAt;
    if (e.participantType === "CONSUMER") {
      latestConsumerText = e.text ?? latestConsumerText;
      if (lastAdvertiserAt && (e.eventAt ?? "") > lastAdvertiserAt) hasReplyAfter = true;
    }
  }
  return { hasConsumerReplyAfterAdvertiser: hasReplyAfter, latestConsumerText };
}

export function isActiveClient(clientStatus: boolean | null): boolean {
  return clientStatus !== false;
}

export function needsConversationFetch(
  existing:
    | { status: LsaLeadStatus; firstAutoReplyAt: Date | null; lastSyncedAt: Date | null }
    | null,
  now: Date,
  freshnessMs: number = FRESHNESS_MS
): boolean {
  if (!existing) return true;
  if (existing.status === LsaLeadStatus.BOOKED || existing.status === LsaLeadStatus.ARCHIVED) {
    return false;
  }
  if (existing.status === LsaLeadStatus.NEW && existing.firstAutoReplyAt == null) return true;
  const fresh =
    existing.lastSyncedAt != null && now.getTime() - existing.lastSyncedAt.getTime() < freshnessMs;
  return !fresh;
}

export function needsFirstReply(
  lead: { status: LsaLeadStatus; firstAutoReplyAt: Date | null },
  hasAdvertiserMessage: boolean
): boolean {
  return lead.status === LsaLeadStatus.NEW && lead.firstAutoReplyAt == null && !hasAdvertiserMessage;
}

/** Active magnet clients (client_status != false) with an LSA customer id, split. */
export async function listActiveLsaCustomerIds(): Promise<Set<string>> {
  if (!isMagnetConfigured()) return new Set();
  const rows = await magnetQuery<{ lsa_customer_id: string | null }>(
    "SELECT lsa_customer_id FROM clients WHERE lsa_customer_id IS NOT NULL AND lsa_customer_id <> '' AND client_status IS DISTINCT FROM false"
  );
  const ids = new Set<string>();
  for (const r of rows) {
    for (const id of (r.lsa_customer_id ?? "").split(",").map((s) => s.trim())) {
      if (id) ids.add(id);
    }
  }
  return ids;
}

export type SyncedLead = {
  lead: LsaLead;
  conversationFetched: boolean;
  hasAdvertiserMessage: boolean;
  latestConsumerText: string | null;
};

/**
 * Read-only ingestion for one LSA account: upsert MESSAGE leads + inbound
 * (consumer) messages from Google's conversation. Never sends. Returns the
 * persisted rows + conversation facts so the reply pass needn't re-fetch.
 */
export async function syncClientLeads(lsaCustomerId: string): Promise<SyncedLead[]> {
  if (!isAdsReplyConfigured()) return [];
  const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  const alertsOn = !!cfg?.alertsEnabled;
  const now = new Date();
  const leads = await searchLeads(lsaCustomerId, WINDOW_DAYS);
  const out: SyncedLead[] = [];
  let fetches = 0;

  for (const lead of leads) {
    if (lead.leadType !== "MESSAGE") continue;
    const existing = await prisma.lsaLead.findUnique({ where: { googleLeadId: lead.googleLeadId } });

    const shouldFetch = needsConversationFetch(existing, now) && fetches < CONVO_CAP;
    let convo: ConversationEntry[] = [];
    let hasAdvertiserMessage = false;
    let latestConsumerText: string | null = null;
    let consumerReplied = false;
    if (shouldFetch) {
      fetches += 1;
      const resource = lead.resourceName || leadResourceName(lsaCustomerId, lead.googleLeadId);
      convo = await searchLeadConversations(lsaCustomerId, resource);
      hasAdvertiserMessage = convo.some((e) => e.participantType === "ADVERTISER");
      const cls = classifyLatestConsumerMessage(convo);
      latestConsumerText = cls.latestConsumerText;
      consumerReplied = cls.hasConsumerReplyAfterAdvertiser;
    }

    let row = existing;
    let created = false;
    if (!existing) {
      try {
        row = await prisma.lsaLead.create({
          data: {
            googleLeadId: lead.googleLeadId,
            lsaCustomerId,
            leadType: lead.leadType,
            contactName: lead.contactName,
            phone: lead.phone,
            categoryId: lead.categoryId,
            serviceId: lead.serviceId,
            status: LsaLeadStatus.NEW,
            leadCreatedAt: lead.createdAt ? new Date(lead.createdAt.replace(" ", "T")) : null,
            lastMessageAt: now,
            lastSyncedAt: shouldFetch ? now : null,
          },
        });
        created = true;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
          row = await prisma.lsaLead.findUnique({ where: { googleLeadId: lead.googleLeadId } });
        } else {
          throw e;
        }
      }
    } else if (shouldFetch) {
      // Consumer reply → RESPONDED (never overwrite a human BOOKED/ARCHIVED).
      const data: Prisma.LsaLeadUpdateInput = { lastSyncedAt: now };
      if (existing.status === LsaLeadStatus.NEW && consumerReplied) {
        data.status = LsaLeadStatus.RESPONDED;
        data.nextFollowupAt = null;
        data.lastMessageAt = now;
      }
      row = await prisma.lsaLead.update({ where: { id: existing.id }, data });
      if (data.status === LsaLeadStatus.RESPONDED && alertsOn) {
        await notifyDiscord("lsa-leads", {
          embeds: [
            {
              title: `LSA lead replied: ${existing.contactName ?? "Unknown"}`,
              description: latestConsumerText ?? "",
              color: 0x18cfe3,
            },
          ],
        });
      }
    }

    // Inbound (consumer) messages — deduped by googleConversationId.
    if (shouldFetch && row) {
      const inbound = convo
        .filter((e) => e.participantType === "CONSUMER" && e.googleConversationId)
        .map((e) => ({
          leadId: row!.id,
          direction: LsaMessageDirection.INBOUND,
          source: LsaMessageSource.LEAD,
          body: e.text ?? "",
          googleConversationId: e.googleConversationId,
        }));
      if (inbound.length > 0) {
        await prisma.lsaMessage.createMany({ data: inbound, skipDuplicates: true });
      }
    }

    if (created && row && alertsOn) {
      await notifyDiscord("lsa-leads", {
        embeds: [
          {
            title: `New LSA lead: ${row.contactName ?? "Unknown"}`,
            description: latestConsumerText ?? "(no message yet)",
            color: 0x36d399,
          },
        ],
      });
    }

    if (row) {
      out.push({
        lead: row,
        conversationFetched: shouldFetch,
        hasAdvertiserMessage,
        latestConsumerText,
      });
    }
  }
  return out;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest src/lib/lsa/__tests__/sync.test.ts`
Expected: PASS.

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/lsa/sync.ts src/lib/lsa/__tests__/sync.test.ts
git commit -m "feat(lsa): read-only lead sync engine + pure helpers

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: Refactor scheduler — `tickLsaReply` + register `tickLsaSync`

**Files:**
- Modify: `src/lib/lsa/scheduler.ts` (remove `tickLsaPoller` + local `classifyLatestConsumerMessage`; add `tickLsaReply`; keep `tickLsaFollowups`)
- Modify: `src/lib/lsa/__tests__/scheduler.test.ts` (repoint classifier import)
- Modify: `src/lib/scheduler.ts` (cron registration)

**Interfaces:**
- Consumes: `syncClientLeads`, `needsFirstReply`, `listActiveLsaCustomerIds` (Task 2); `draftLeadReply`, `selectTemplate`; `configToDrafterConfig`, `parseFollowups`; `initialFollowupState`; `appendLeadConversation`, `leadResourceName`, `isAdsReplyConfigured`; `prisma`; enums.
- Produces: `tickLsaSync(): Promise<{ synced: number; failed: number }>`, `tickLsaReply(): Promise<{ ran: number; failed: number }>`, `tickLsaFollowups()` (unchanged).

- [ ] **Step 1: Repoint the classifier test import**

In `src/lib/lsa/__tests__/scheduler.test.ts`, change the import from `@/lib/lsa/scheduler` to `@/lib/lsa/sync` for `classifyLatestConsumerMessage` (the function moved). Leave the test bodies unchanged.

- [ ] **Step 2: Run it to confirm it still passes after the move (after Step 3)**

(Ordering note: this test passes once Step 3 removes the duplicate + scheduler.ts compiles. Run in Step 5.)

- [ ] **Step 3: Rewrite `src/lib/lsa/scheduler.ts`**

Replace the entire file with:

```ts
import prisma from "@/lib/prisma";
import { LsaLeadStatus, LsaMessageDirection, LsaMessageSource } from "@prisma/client";
import {
  isAdsReplyConfigured,
  appendLeadConversation,
  leadResourceName,
} from "./ads-api";
import { draftLeadReply, selectTemplate } from "./reply-drafter";
import { configToDrafterConfig, parseFollowups } from "./automation-config";
import { initialFollowupState, advanceFollowup } from "./followups";
import {
  syncClientLeads,
  needsFirstReply,
  listActiveLsaCustomerIds,
} from "./sync";

const BATCH = 50;

/**
 * Ingestion for VIEW-ONLY clients: sync every active client with an LSA id
 * that is NOT enabled (enabled clients are synced every 2 min by
 * tickLsaReply). Read-only — never sends.
 */
export async function tickLsaSync(): Promise<{ synced: number; failed: number }> {
  if (!isAdsReplyConfigured()) return { synced: 0, failed: 0 };
  const activeIds = await listActiveLsaCustomerIds();
  const enabled = new Set(
    (await prisma.lsaAutomationConfig.findMany({ where: { enabled: true }, select: { lsaCustomerId: true } }))
      .map((c) => c.lsaCustomerId)
  );
  let synced = 0;
  let failed = 0;
  for (const id of activeIds) {
    if (enabled.has(id)) continue; // covered by tickLsaReply
    try {
      await syncClientLeads(id);
      synced += 1;
    } catch (err) {
      console.error(`[lsa-sync] failed for ${id}:`, err instanceof Error ? err.message : err);
      failed += 1;
    }
  }
  return { synced, failed };
}

/**
 * Reply pass for ENABLED + ACTIVE clients: sync (fresh) then send the first
 * auto-reply to NEW leads that haven't been replied to. The firstAutoReplyAt
 * claim is the idempotency guard.
 */
export async function tickLsaReply(): Promise<{ ran: number; failed: number }> {
  if (!isAdsReplyConfigured()) return { ran: 0, failed: 0 };
  const activeIds = await listActiveLsaCustomerIds();
  const configs = await prisma.lsaAutomationConfig.findMany({ where: { enabled: true } });
  let ran = 0;
  let failed = 0;

  for (const cfg of configs) {
    if (!activeIds.has(cfg.lsaCustomerId)) continue; // cancelled client — skip
    try {
      const synced = await syncClientLeads(cfg.lsaCustomerId);
      for (const s of synced) {
        if (!needsFirstReply(s.lead, s.hasAdvertiserMessage)) continue;
        const now = new Date();
        const claimed = await prisma.lsaLead.updateMany({
          where: { id: s.lead.id, firstAutoReplyAt: null, status: LsaLeadStatus.NEW },
          data: { firstAutoReplyAt: now },
        });
        if (claimed.count !== 1) continue; // another tick claimed it

        const drafter = configToDrafterConfig(cfg);
        const { template } = selectTemplate(drafter, { phone: s.lead.phone }, now);
        const reply = await draftLeadReply({
          template,
          businessInfo: cfg.businessInfo,
          replyInstructions: cfg.replyInstructions,
          leadMessage: s.latestConsumerText ?? "",
          contactName: s.lead.contactName,
        });
        const resource = leadResourceName(cfg.lsaCustomerId, s.lead.googleLeadId);
        await appendLeadConversation(cfg.lsaCustomerId, resource, reply);
        await prisma.lsaMessage.create({
          data: {
            leadId: s.lead.id,
            direction: LsaMessageDirection.OUTBOUND,
            source: LsaMessageSource.AUTO_REPLY,
            body: reply,
          },
        });
        const fu = initialFollowupState(parseFollowups(cfg.followups), now);
        await prisma.lsaLead.update({
          where: { id: s.lead.id },
          data: {
            nextFollowupAt: fu.nextFollowupAt,
            followupIndex: fu.followupIndex,
            sequenceComplete: fu.sequenceComplete,
            lastMessageAt: now,
          },
        });
        ran += 1;
      }
    } catch (err) {
      console.error(`[lsa-reply] failed for ${cfg.lsaCustomerId}:`, err instanceof Error ? err.message : err);
      failed += 1;
    }
  }
  return { ran, failed };
}

export async function tickLsaFollowups(): Promise<{ ran: number; failed: number }> {
  if (!isAdsReplyConfigured()) return { ran: 0, failed: 0 };
  const now = new Date();
  const due = await prisma.lsaLead.findMany({
    where: {
      status: LsaLeadStatus.NEW,
      sequenceComplete: false,
      nextFollowupAt: { lte: now, not: null },
    },
    take: BATCH,
  });
  let ran = 0;
  let failed = 0;

  for (const lead of due) {
    try {
      const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId: lead.lsaCustomerId } });
      if (!cfg || !cfg.enabled) {
        await prisma.lsaLead.update({ where: { id: lead.id }, data: { nextFollowupAt: null, sequenceComplete: true } });
        continue;
      }
      const steps = parseFollowups(cfg.followups);
      const step = advanceFollowup(steps, lead.followupIndex, now);
      const claimed = await prisma.lsaLead.updateMany({
        where: { id: lead.id, followupIndex: lead.followupIndex, sequenceComplete: false, status: LsaLeadStatus.NEW },
        data: {
          followupIndex: step.followupIndex,
          nextFollowupAt: step.nextFollowupAt,
          sequenceComplete: step.sequenceComplete,
          lastMessageAt: new Date(),
        },
      });
      if (claimed.count !== 1) continue;

      if (step.templateToSend) {
        const resource = leadResourceName(lead.lsaCustomerId, lead.googleLeadId);
        const drafter = configToDrafterConfig(cfg);
        const reply = await draftLeadReply({
          template: step.templateToSend,
          businessInfo: cfg.businessInfo,
          replyInstructions: cfg.replyInstructions,
          leadMessage: "",
          contactName: lead.contactName,
        });
        await appendLeadConversation(lead.lsaCustomerId, resource, reply);
        await prisma.lsaMessage.create({
          data: { leadId: lead.id, direction: LsaMessageDirection.OUTBOUND, source: LsaMessageSource.FOLLOWUP, body: reply },
        });
      }
      ran += 1;
    } catch (err) {
      console.error(`[lsa-followups] failed for lead ${lead.id}:`, err instanceof Error ? err.message : err);
      try {
        await prisma.lsaLead.update({ where: { id: lead.id }, data: { nextFollowupAt: null } });
      } catch {}
      failed += 1;
    }
  }
  return { ran, failed };
}
```

- [ ] **Step 4: Update the global scheduler registration**

In `src/lib/scheduler.ts`: change the import `import { tickLsaPoller, tickLsaFollowups } from "@/lib/lsa/scheduler";` to `import { tickLsaSync, tickLsaReply, tickLsaFollowups } from "@/lib/lsa/scheduler";`. Replace the existing LSA poller `cron.schedule("*/2 * * * *", …)` block with these two (keep the follow-ups block as-is):

```ts
  // LSA reply pass — every 2 min: sync + auto-reply for enabled+active clients.
  cron.schedule("*/2 * * * *", async () => {
    try {
      const { ran, failed } = await tickLsaReply();
      if (ran > 0 || failed > 0) console.log(`[scheduler] lsa reply: ${ran} sent, ${failed} failed`);
    } catch (err) {
      console.error("[scheduler] lsa reply crashed:", err);
    }
  });

  // LSA sync — every 10 min: ingestion for view-only (active, not-enabled) clients.
  cron.schedule("*/10 * * * *", async () => {
    try {
      const { synced, failed } = await tickLsaSync();
      if (synced > 0 || failed > 0) console.log(`[scheduler] lsa sync: ${synced} synced, ${failed} failed`);
    } catch (err) {
      console.error("[scheduler] lsa sync crashed:", err);
    }
  });
```

- [ ] **Step 5: Run tests + typecheck**

Run: `npx jest src/lib/lsa && npx tsc --noEmit`
Expected: sync + scheduler classifier tests PASS; tsc clean. (If any other file imported `tickLsaPoller` or `classifyLatestConsumerMessage` from `scheduler`, repoint it — grep `tickLsaPoller` and `classifyLatestConsumerMessage` to confirm none remain except the sync definition.)

- [ ] **Step 6: Commit**

```bash
git add src/lib/lsa/scheduler.ts src/lib/lsa/__tests__/scheduler.test.ts src/lib/scheduler.ts
git commit -m "refactor(lsa): unified sync + claim-based reply pass replaces poller

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 4: Active-only filter + admin viewer actions

**Files:**
- Modify: `src/actions/lsa-automation.ts`

**Interfaces:**
- Consumes: `listActiveLsaCustomerIds` from `@/lib/lsa/sync`; `syncClientLeads` from `@/lib/lsa/sync`; existing `LsaLeadListItem`/`LsaThreadMessage` types (already exported).
- Produces: `listClientLsaLeads(lsaCustomerId): Promise<LsaLeadListItem[]>`, `getClientLsaLeadThread(lsaCustomerId, leadId): Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] }>`, `refreshClientLsaLeads(lsaCustomerId): Promise<{ ok: true } | { error: string }>`. `listLsaAccounts` filtered to active clients.

- [ ] **Step 1: Filter `listLsaAccounts` to active clients**

In `src/actions/lsa-automation.ts`, change the `listLsaAccounts` SQL to add the active guard:

```ts
  const clients = await magnetQuery<{ id: number; business_name: string; lsa_customer_id: string | null }>(
    "SELECT id, business_name, lsa_customer_id FROM clients WHERE lsa_customer_id IS NOT NULL AND lsa_customer_id <> '' AND client_status IS DISTINCT FROM false"
  );
```

- [ ] **Step 2: Add the active-client guard + viewer actions**

Append to `src/actions/lsa-automation.ts` (add imports at top: `import { listActiveLsaCustomerIds, syncClientLeads } from "@/lib/lsa/sync";`):

```ts
async function requireActiveLsaClient(lsaCustomerId: string): Promise<void> {
  await requireAdminOrManager();
  const active = await listActiveLsaCustomerIds();
  if (!active.has(lsaCustomerId)) {
    throw new Error("This LSA account is not linked to an active client.");
  }
}

export async function listClientLsaLeads(lsaCustomerId: string): Promise<LsaLeadListItem[]> {
  await requireActiveLsaClient(lsaCustomerId);
  const leads = await prisma.lsaLead.findMany({
    where: { lsaCustomerId },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
  });
  return leads.map((l) => ({
    id: l.id,
    googleLeadId: l.googleLeadId,
    contactName: l.contactName,
    phone: l.phone,
    status: l.status,
    lastMessageAt: l.lastMessageAt?.toISOString() ?? null,
    feedbackSubmitted: l.feedbackSubmitted,
  }));
}

export async function getClientLsaLeadThread(
  lsaCustomerId: string,
  leadId: string
): Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] }> {
  await requireActiveLsaClient(lsaCustomerId);
  const lead = await prisma.lsaLead.findUnique({ where: { id: leadId } });
  if (!lead || lead.lsaCustomerId !== lsaCustomerId) throw new Error("Lead not found for this account");
  const messages = await prisma.lsaMessage.findMany({ where: { leadId }, orderBy: { sentAt: "asc" } });
  return {
    lead: {
      id: lead.id,
      googleLeadId: lead.googleLeadId,
      contactName: lead.contactName,
      phone: lead.phone,
      status: lead.status,
      lastMessageAt: lead.lastMessageAt?.toISOString() ?? null,
      feedbackSubmitted: lead.feedbackSubmitted,
    },
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      source: m.source,
      body: m.body,
      sentAt: m.sentAt.toISOString(),
    })),
  };
}

export async function refreshClientLsaLeads(
  lsaCustomerId: string
): Promise<{ ok: true } | { error: string }> {
  await requireActiveLsaClient(lsaCustomerId);
  try {
    await syncClientLeads(lsaCustomerId);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Sync failed" };
  }
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}
```

(Note: `LsaLeadListItem` and `LsaThreadMessage` are already exported in this file from the Phase-1 project-scoped actions — reuse them; do not redeclare.)

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS. If `LsaLeadListItem`/`LsaThreadMessage` are declared later in the file than these new functions, move the new functions below their declarations (or the type declarations up) so references resolve.

- [ ] **Step 4: Commit**

```bash
git add src/actions/lsa-automation.ts
git commit -m "feat(lsa): active-only filter + admin lead viewer actions

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 5: Reusable read-only inbox component

**Files:**
- Create: `src/components/lsa/LsaInboxView.tsx`

**Interfaces:**
- Consumes: `LsaLeadListItem`, `LsaThreadMessage` (import type from `@/actions/lsa-automation`); `lsa-ui` primitives.
- Produces: `LsaInboxView({ loadLeads, loadThread, onRefresh })` — a read-only two-pane inbox (lead list + thread). No composer, no action buttons.

- [ ] **Step 1: Implement `LsaInboxView.tsx`**

```tsx
"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Inbox, Phone, Radio, CircleDashed, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  LeadStatusChip,
  LeadAvatar,
  relativeTime,
} from "@/components/lsa/lsa-ui";
import type { LsaLeadListItem, LsaThreadMessage } from "@/actions/lsa-automation";

const SOURCE_LABEL: Record<string, string> = {
  LEAD: "Lead",
  AUTO_REPLY: "Auto-reply",
  FOLLOWUP: "Follow-up",
  MANUAL: "Team",
};

export function LsaInboxView({
  loadLeads,
  loadThread,
  onRefresh,
}: {
  loadLeads: () => Promise<LsaLeadListItem[]>;
  loadThread: (leadId: string) => Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] }>;
  onRefresh?: () => Promise<{ ok: true } | { error: string }>;
}) {
  const [leads, setLeads] = useState<LsaLeadListItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, startRefresh] = useTransition();

  const refresh = useCallback(async () => {
    try {
      const rows = await loadLeads();
      setLeads(rows);
      setActiveId((cur) => cur ?? rows[0]?.id ?? null);
    } finally {
      setLoaded(true);
    }
  }, [loadLeads]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    void refresh();
  }, [refresh]);
  /* eslint-enable react-hooks/set-state-in-effect */

  function onRefreshClick() {
    if (!onRefresh) return;
    startRefresh(async () => {
      const res = await onRefresh();
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      await refresh();
      toast.success("Refreshed from Google");
    });
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] min-h-[460px] rounded-xl border border-border/60 overflow-hidden">
      <div className="flex flex-col border-b border-border/50 md:border-b-0 md:border-r">
        <div className="flex items-center justify-between gap-2 px-3 h-12 border-b border-border/50 shrink-0">
          <span className="text-[12px] font-semibold tabular-nums">
            {leads.length} conversation{leads.length === 1 ? "" : "s"}
          </span>
          {onRefresh && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1.5 text-[11.5px]"
              disabled={refreshing}
              onClick={onRefreshClick}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto max-h-[60vh]">
          {!loaded ? (
            <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-muted-foreground">
              <CircleDashed className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : leads.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-muted/60 ring-1 ring-inset ring-border/60">
                <Radio className="h-4 w-4 text-muted-foreground" />
              </div>
              <p className="text-[12px] text-muted-foreground max-w-[200px]">
                No leads synced yet. Try Refresh to pull the latest from Google.
              </p>
            </div>
          ) : (
            <ul>
              {leads.map((l) => {
                const active = activeId === l.id;
                return (
                  <li key={l.id}>
                    <button
                      onClick={() => setActiveId(l.id)}
                      className={`group relative flex w-full items-center gap-3 px-3 py-2.5 text-left border-b border-border/25 transition-colors ${
                        active ? "bg-emerald-500/[0.07]" : "hover:bg-muted/30"
                      }`}
                    >
                      <span
                        aria-hidden
                        className={`absolute left-0 top-2 bottom-2 w-[2.5px] rounded-r-full bg-emerald-500 transition-opacity ${
                          active ? "opacity-100" : "opacity-0"
                        }`}
                      />
                      <LeadAvatar id={l.id} name={l.contactName} size={34} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] font-semibold truncate leading-tight">
                            {l.contactName ?? "Unknown lead"}
                          </span>
                          <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
                            {relativeTime(l.lastMessageAt)}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                          <LeadStatusChip status={l.status} />
                          {l.phone && (
                            <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground tabular-nums truncate">
                              <Phone className="h-3 w-3 shrink-0" />
                              {l.phone}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {activeId ? (
        <ThreadPane key={activeId} leadId={activeId} loadThread={loadThread} />
      ) : (
        <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-muted/60 ring-1 ring-inset ring-border/60">
            <Inbox className="h-5 w-5 text-muted-foreground" />
          </div>
          <p className="text-[13px] text-muted-foreground">Select a lead to view the conversation.</p>
        </div>
      )}
    </div>
  );
}

function ThreadPane({
  leadId,
  loadThread,
}: {
  leadId: string;
  loadThread: (leadId: string) => Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] }>;
}) {
  const [lead, setLead] = useState<LsaLeadListItem | null>(null);
  const [messages, setMessages] = useState<LsaThreadMessage[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const t = await loadThread(leadId);
    setLead(t.lead);
    setMessages(t.messages);
  }, [leadId, loadThread]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    void load();
  }, [load]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    endRef.current?.scrollIntoView();
  }, [messages.length]);

  return (
    <div className="flex flex-col max-h-[60vh]">
      <div className="flex items-center gap-2.5 px-4 h-12 border-b border-border/50 shrink-0">
        <LeadAvatar id={leadId} name={lead?.contactName} size={30} />
        <p className="text-[13px] font-semibold truncate">{lead?.contactName ?? "Lead"}</p>
        {lead && <LeadStatusChip status={lead.status} />}
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {messages.length === 0 && (
          <div className="flex items-center justify-center py-10 text-[12px] text-muted-foreground">
            No messages yet.
          </div>
        )}
        {messages.map((m) => {
          const outbound = m.direction === "OUTBOUND";
          return (
            <div key={m.id} className={`flex flex-col gap-1 ${outbound ? "items-end" : "items-start"}`}>
              <div
                className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed ring-1 ring-inset ${
                  outbound
                    ? "bg-emerald-500/12 ring-emerald-500/20 rounded-br-md"
                    : "bg-muted/70 ring-border/50 rounded-bl-md"
                }`}
              >
                {m.body}
              </div>
              <div className="flex items-center gap-1.5 px-1 text-[10px] text-muted-foreground">
                <span className="font-medium">{SOURCE_LABEL[m.source] ?? m.source}</span>
                <span aria-hidden>·</span>
                <span className="tabular-nums">{relativeTime(m.sentAt)}</span>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Typecheck + lint**

Run: `npx tsc --noEmit && npx eslint src/components/lsa/LsaInboxView.tsx`
Expected: PASS (0 errors on the new file).

- [ ] **Step 3: Commit**

```bash
git add src/components/lsa/LsaInboxView.tsx
git commit -m "feat(lsa): reusable read-only inbox component

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 6: Tools page — "View messages" dialog

**Files:**
- Modify: `src/components/tools/lsa/LsaAutomationView.tsx`

**Interfaces:**
- Consumes: `LsaInboxView` (Task 5); `listClientLsaLeads`, `getClientLsaLeadThread`, `refreshClientLsaLeads` (Task 4).

- [ ] **Step 1: Add a "View messages" action + inbox dialog**

In `src/components/tools/lsa/LsaAutomationView.tsx`:

1. Add imports:
```ts
import { MessageSquare } from "lucide-react";
import { LsaInboxView } from "@/components/lsa/LsaInboxView";
import {
  listClientLsaLeads,
  getClientLsaLeadThread,
  refreshClientLsaLeads,
} from "@/actions/lsa-automation";
```
2. Add state next to `editing` in `LsaAutomationView`:
```ts
  const [viewing, setViewing] = useState<LsaAccountView | null>(null);
```
3. In the account row's action cell (the `<td>` with the Configure button), add a "Messages" button before the Configure button:
```tsx
<Button
  size="sm"
  variant="ghost"
  className="gap-1.5 h-8"
  onClick={() => setViewing(row)}
>
  <MessageSquare className="h-3.5 w-3.5" />
  Messages
</Button>
```
4. Render the dialog at the component root (next to the existing `{editing && <ConfigDialog … />}`):
```tsx
{viewing && (
  <Dialog open onOpenChange={(o) => !o && setViewing(null)}>
    <DialogContent className="max-w-[min(1100px,95vw)] max-h-[90vh] overflow-hidden gap-0">
      <DialogHeader className="pb-3">
        <DialogTitle className="text-[16px] tracking-tight truncate">
          {viewing.businessName} — messages
        </DialogTitle>
      </DialogHeader>
      <LsaInboxView
        loadLeads={() => listClientLsaLeads(viewing.lsaCustomerId)}
        loadThread={(leadId) => getClientLsaLeadThread(viewing.lsaCustomerId, leadId)}
        onRefresh={() => refreshClientLsaLeads(viewing.lsaCustomerId)}
      />
    </DialogContent>
  </Dialog>
)}
```

- [ ] **Step 2: Typecheck + lint**

Run: `npx tsc --noEmit && npx eslint "src/components/tools/lsa/LsaAutomationView.tsx"`
Expected: PASS (0 errors on the file; pre-existing repo-wide lint elsewhere is fine).

- [ ] **Step 3: Commit**

```bash
git add "src/components/tools/lsa/LsaAutomationView.tsx"
git commit -m "feat(lsa): view a client's messages from the Tools page

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 7: Docs + final sweep

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Update the LSA Auto-Reply section**

In `CLAUDE.md`, update the "### LSA Auto-Reply" section to reflect the new model: the unified read-only `syncClientLeads` (single writer of leads + inbound messages for all **active** clients), the two ticks `tickLsaSync` (~10 min, view-only active clients) + `tickLsaReply` (2 min, enabled+active, claim-based via `firstAutoReplyAt`) replacing `tickLsaPoller`, `tickLsaFollowups` unchanged, the Tools-page per-client **read-only message viewer** (`LsaInboxView`), and the active-only rule (`client_status !== false`; cancelled clients drop out). Keep it ~12 lines in the file's style. Do not overstate (still MESSAGE-leads only; project-tab inbox + Tools-view actions still deferred).

- [ ] **Step 2: Full sweep**

Run: `npx jest src/lib/lsa && npx tsc --noEmit && npm run lint`
Expected: LSA unit tests PASS, tsc clean, no NEW lint errors in touched files (pre-existing repo-wide errors acceptable).

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(lsa): unified sync + reply model, message viewer

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Post-implementation (manual, with the user)
- Reload `/tools/lsa`, click **Messages** on a client, confirm the inbox loads from the DB and **Refresh** pulls live. Check light + dark.
- Confirm auto-reply still fires end-to-end for the enabled test client (the refactor changed the send path) during the pilot.
- Watch the 15k/day quota as the sync covers more clients; tune `tickLsaSync` cadence / `CONVO_CAP` if needed.

## Self-Review (completed)
- **Spec coverage:** unified sync (Task 2) · tickLsaSync/tickLsaReply split + claim (Task 3) · active-only (Tasks 2 `listActiveLsaCustomerIds`, 4 filter+guard) · inbound-only dedupe by conversation id (Task 2) · schema `firstAutoReplyAt`/`lastSyncedAt`/unique (Task 1) · Tools viewer + reusable component (Tasks 5, 6) · Refresh (Tasks 4, 5, 6) · docs (Task 7). All spec sections map to a task.
- **Placeholder scan:** none — every step has concrete code/commands.
- **Type consistency:** `SyncedLead` (Task 2) consumed in Task 3; `needsFirstReply`/`listActiveLsaCustomerIds`/`syncClientLeads` (Task 2) consumed in Tasks 3–4; `LsaLeadListItem`/`LsaThreadMessage` (existing) reused in Tasks 4–5; `classifyLatestConsumerMessage` moved to sync.ts and its test repointed (Task 3).
