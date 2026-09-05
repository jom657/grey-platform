# LSA Auto-Reply (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Auto-reply to Google Local Services Ads message leads (with a configurable follow-up sequence), plus a per-client config surface, a per-project lead inbox, alerts, and manual lead actions (mark booked/archived + submit rating) — all native inside MagnetOS.

**Architecture:** A new Google Ads **v22** REST client (`src/lib/lsa/ads-api.ts`) reads leads/conversations via GAQL and writes replies (`appendLeadConversation`) + ratings (`provideLeadFeedback`), reusing the existing LSA OAuth token helper. Two node-cron ticks (a poller and a follow-up runner) registered in the existing scheduler drive automation off three new Prisma models. Config lives on a new **Tools → LSA Automation** admin page; the conversation inbox is surfaced per-project via a new gated project tab that mirrors the GHL tab. AI reply drafting uses Claude Haiku via the Anthropic API (never the subscription/sidecar — client-facing).

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript (strict), Prisma 7 + PostgreSQL, node-cron, `@anthropic-ai/sdk` (Haiku), Jest + ts-jest, zod, shadcn/ui + Tailwind v4.

## Global Constraints

- Prisma client import: `import prisma from "@/lib/prisma"` (default export). Enums/types: `import { X } from "@prisma/client"`. **Do NOT** import from `@/generated/prisma` (stale CLAUDE.md note; the generated-client output is commented out — the client resolves to `@prisma/client`).
- Prisma model style: `id String @id @default(cuid())`, camelCase fields, **no** `@map`/`@@map`, `Json` for JSONB, long text `@db.Text`, `createdAt DateTime @default(now())`, `updatedAt DateTime @updatedAt`, `@@index`/`@@unique` at model bottom.
- Migrations: `npx prisma migrate dev --name <snake_case>` (uses `SHADOW_DATABASE_URL` → `mm_shadow`). Schema edits MUST ship with a committed migration.
- Google Ads API version pinned as `GADS_API_VERSION = "v22"` (v19–v21 are sunset). Every Google Ads call sends headers `Authorization: Bearer <token>`, `developer-token: <GOOGLE_ADS_DEVELOPER_TOKEN>`, `login-customer-id: <GOOGLE_LSA_MANAGER_CUSTOMER_ID stripped of dashes>`.
- `local_services_lead.lead_status` is a **read-only** report field — there is NO API mutate. "Booked/archived" is a **MagnetOS-internal** `LsaLead.status`, never written to Google. Only `appendLeadConversation` (reply) and `provideLeadFeedback` (rating) write to Google.
- AI drafting: Claude Haiku `claude-haiku-4-5-20251001` via `@anthropic-ai/sdk` reading `process.env.ANTHROPIC_API_KEY`. Missing key ⇒ fall back to the raw template (no throw). NEVER route reply drafting through the `claude -p` sidecar (client-facing ⇒ Anthropic Consumer ToS).
- Auth gates: admin surfaces use `requireAdminOrManager()` from `@/lib/agents/auth` (allows ADMIN/MANAGER/MEMBER, blocks CLIENT). Project-scoped actions re-derive the LSA customer id server-side (mirror `requireProjectLocationId`) — never trust a client-passed customer id.
- Discord notifier: add a typed channel to `DiscordChannelKey` + `ENV_VAR_BY_CHANNEL` in `src/lib/notifications/discord.ts`. Missing env ⇒ silent no-op.
- Tests live in `src/**/__tests__/**/*.test.ts` (ts-jest, `@/` mapper). Run a single file with `npx jest <path>`.
- Single-Railway-instance assumption for crons (documented caveat; idempotency via `nextRunAt` advancement + unique keys).
- Work on a feature branch off `staging` (`feat/lsa-auto-reply`). Commit per task. Do NOT push without explicit user approval.

---

## File Structure

**Create:**
- `src/lib/lsa/ads-types.ts` — TS types for the reply subsystem (`LeadRecord`, `ConversationEntry`, `LeadRating`).
- `src/lib/lsa/ads-api.ts` — Google Ads v22 client (GAQL read + `appendLeadConversation` + `provideLeadFeedback`).
- `src/lib/lsa/reply-drafter.ts` — template selection + Haiku draft (fallback to template).
- `src/lib/lsa/followups.ts` — pure follow-up state machine.
- `src/lib/lsa/automation-config.ts` — resolve enabled configs ↔ customer ids ↔ magnet clients; `parseFollowups`.
- `src/lib/lsa/scheduler.ts` — `tickLsaPoller()` + `tickLsaFollowups()` (+ pure `planNewLeadReply` / decision helpers).
- `src/actions/lsa-automation.ts` — server actions: config CRUD, account listing, per-project inbox/thread, manual reply, mark, feedback; private `requireProjectLsaCustomerId`.
- `src/app/(dashboard)/tools/lsa/page.tsx` — Tools → LSA Automation page (RSC).
- `src/components/tools/lsa/LsaAutomationView.tsx` — accounts table + config editor (client).
- `src/components/project/project-lsa/ProjectLsaTab.tsx` — per-project inbox (client).
- `src/lib/lsa/__tests__/ads-api.test.ts`, `reply-drafter.test.ts`, `followups.test.ts`, `automation-config.test.ts`, `scheduler.test.ts`.

**Modify:**
- `prisma/schema.prisma` — 3 models + 3 enums (+ migration).
- `src/lib/notifications/discord.ts` — add `"lsa-leads"` channel.
- `src/lib/scheduler.ts` — register the two LSA ticks.
- `src/components/shared/sidebar.tsx` — new "Tools" group (ADMIN/MANAGER).
- `src/app/(dashboard)/projects/[projectId]/page.tsx` — thread `lsaCustomerId` prop.
- `src/components/project/project-page-tabs.tsx` — gated "LSA" tab.
- `CLAUDE.md` — env var + architecture section.

---

## Task 1: Prisma schema — models, enums, migration

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_lsa_auto_reply/migration.sql` (generated)

**Interfaces:**
- Produces: Prisma models `LsaAutomationConfig`, `LsaLead`, `LsaMessage`; enums `LsaLeadStatus` (NEW/RESPONDED/BOOKED/ARCHIVED), `LsaMessageDirection` (INBOUND/OUTBOUND), `LsaMessageSource` (LEAD/AUTO_REPLY/FOLLOWUP/MANUAL).

- [ ] **Step 1: Create the feature branch**

```bash
git checkout staging && git checkout -b feat/lsa-auto-reply
```

- [ ] **Step 2: Add enums + models to the schema**

Append to `prisma/schema.prisma`:

```prisma
enum LsaLeadStatus {
  NEW
  RESPONDED
  BOOKED
  ARCHIVED
}

enum LsaMessageDirection {
  INBOUND
  OUTBOUND
}

enum LsaMessageSource {
  LEAD
  AUTO_REPLY
  FOLLOWUP
  MANUAL
}

model LsaAutomationConfig {
  id                 String   @id @default(cuid())
  lsaCustomerId      String   @unique
  enabled            Boolean  @default(false)
  businessName       String?
  businessInfo       String?  @db.Text
  replyInstructions  String?  @db.Text
  initialTemplate    String   @db.Text
  followups          Json     @default("[]") // [{ delayMinutes: number, template: string }]
  afterHoursTemplate String?  @db.Text
  noPhoneTemplate    String?  @db.Text
  businessHours      Json? // { start: number(0-23), end: number(0-23) }
  timezone           String   @default("America/New_York")
  alertsEnabled      Boolean  @default(true)
  sensitivity        Int      @default(50)
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt

  @@index([enabled])
}

model LsaLead {
  id                String        @id @default(cuid())
  googleLeadId      String        @unique
  lsaCustomerId     String
  leadType          String
  contactName       String?
  phone             String?
  categoryId        String?
  serviceId         String?
  status            LsaLeadStatus @default(NEW)
  leadCreatedAt     DateTime?
  lastMessageAt     DateTime?
  nextFollowupAt    DateTime?
  followupIndex     Int           @default(0)
  sequenceComplete  Boolean       @default(false)
  feedbackSubmitted Boolean       @default(false)
  rating            String?
  createdAt         DateTime      @default(now())
  updatedAt         DateTime      @updatedAt

  messages LsaMessage[]

  @@index([lsaCustomerId, status])
  @@index([status, nextFollowupAt])
}

model LsaMessage {
  id                  String              @id @default(cuid())
  leadId              String
  direction           LsaMessageDirection
  source              LsaMessageSource
  body                String              @db.Text
  googleConversationId String?
  sentAt              DateTime            @default(now())
  createdAt           DateTime            @default(now())

  lead LsaLead @relation(fields: [leadId], references: [id], onDelete: Cascade)

  @@index([leadId, sentAt])
}
```

- [ ] **Step 3: Create + apply the migration**

Run: `npx prisma migrate dev --name lsa_auto_reply`
Expected: a new folder `prisma/migrations/<ts>_lsa_auto_reply/` with `CREATE TABLE "LsaAutomationConfig" …`, and the client regenerates without error.

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS (new Prisma types resolve from `@prisma/client`).

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(lsa): add auto-reply data model (config, lead, message)"
```

---

## Task 2: Google Ads v22 client — request builders, parsers, network calls

**Files:**
- Create: `src/lib/lsa/ads-types.ts`
- Create: `src/lib/lsa/ads-api.ts`
- Test: `src/lib/lsa/__tests__/ads-api.test.ts`

**Interfaces:**
- Consumes: `getAccessToken()` from `@/lib/lsa/oauth`.
- Produces:
  - `GADS_API_VERSION: string`
  - `isAdsReplyConfigured(): boolean`
  - `leadResourceName(customerId: string, googleLeadId: string): string`
  - `buildLeadsQuery(days: number): string`
  - `buildConversationsQuery(leadResourceName: string): string`
  - `parseLeadRow(row: unknown): LeadRecord`
  - `parseConversationRow(row: unknown): ConversationEntry`
  - `searchLeads(customerId: string, days?: number): Promise<LeadRecord[]>`
  - `searchLeadConversations(customerId: string, leadResourceName: string): Promise<ConversationEntry[]>`
  - `appendLeadConversation(customerId: string, leadResourceName: string, text: string): Promise<void>`
  - `provideLeadFeedback(customerId: string, leadResourceName: string, rating: LeadRating, reasonComment?: string): Promise<void>`
  - Types (`ads-types.ts`): `LeadRecord`, `ConversationEntry`, `LeadRating`.

- [ ] **Step 1: Write the types file**

`src/lib/lsa/ads-types.ts`:

```ts
export type LeadRating = "GOOD" | "BAD";

export type LeadRecord = {
  googleLeadId: string;
  resourceName: string;
  leadType: string; // "MESSAGE" | "PHONE_CALL" | ...
  leadStatus: string;
  contactName: string | null;
  phone: string | null;
  categoryId: string | null;
  serviceId: string | null;
  createdAt: string | null; // ISO-ish from creation_date_time
};

export type ConversationEntry = {
  googleConversationId: string;
  leadResourceName: string;
  channel: string; // "MESSAGE" | "PHONE_CALL" | ...
  participantType: string; // "ADVERTISER" | "CONSUMER"
  eventAt: string | null;
  text: string | null;
};
```

- [ ] **Step 2: Write the failing test for the pure helpers**

`src/lib/lsa/__tests__/ads-api.test.ts`:

```ts
import {
  GADS_API_VERSION,
  leadResourceName,
  buildLeadsQuery,
  buildConversationsQuery,
  parseLeadRow,
  parseConversationRow,
  isAdsReplyConfigured,
} from "@/lib/lsa/ads-api";

describe("ads-api pure helpers", () => {
  it("pins v22", () => {
    expect(GADS_API_VERSION).toBe("v22");
  });

  it("builds a lead resource name", () => {
    expect(leadResourceName("1234567890", "999")).toBe(
      "customers/1234567890/localServicesLeads/999"
    );
  });

  it("builds a leads GAQL query filtered to a window", () => {
    const q = buildLeadsQuery(7);
    expect(q).toContain("FROM local_services_lead");
    expect(q).toContain("local_services_lead.lead_type");
    expect(q).toMatch(/DURING LAST_7_DAYS|creation_date_time/);
  });

  it("builds a conversations GAQL query scoped to a lead", () => {
    const q = buildConversationsQuery("customers/1/localServicesLeads/5");
    expect(q).toContain("FROM local_services_lead_conversation");
    expect(q).toContain("customers/1/localServicesLeads/5");
  });

  it("parses a lead row", () => {
    const row = {
      localServicesLead: {
        resourceName: "customers/1/localServicesLeads/5",
        id: "5",
        leadType: "MESSAGE",
        leadStatus: "NEW",
        categoryId: "xcat",
        serviceId: "xsvc",
        creationDateTime: "2026-09-05 10:00:00",
        contactDetails: { consumerName: "Jane", phoneNumber: "+15551234" },
      },
    };
    const parsed = parseLeadRow(row);
    expect(parsed.googleLeadId).toBe("5");
    expect(parsed.leadType).toBe("MESSAGE");
    expect(parsed.contactName).toBe("Jane");
    expect(parsed.phone).toBe("+15551234");
    expect(parsed.resourceName).toBe("customers/1/localServicesLeads/5");
  });

  it("parses a conversation row", () => {
    const row = {
      localServicesLeadConversation: {
        id: "77",
        localServicesLead: "customers/1/localServicesLeads/5",
        conversationChannel: "MESSAGE",
        participantType: "CONSUMER",
        eventDateTime: "2026-09-05 10:01:00",
        messageDetails: { text: "Are you available?" },
      },
    };
    const parsed = parseConversationRow(row);
    expect(parsed.googleConversationId).toBe("77");
    expect(parsed.participantType).toBe("CONSUMER");
    expect(parsed.text).toBe("Are you available?");
  });

  it("reports not configured when the developer token is absent", () => {
    const prev = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
    delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
    expect(isAdsReplyConfigured()).toBe(false);
    if (prev) process.env.GOOGLE_ADS_DEVELOPER_TOKEN = prev;
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx jest src/lib/lsa/__tests__/ads-api.test.ts`
Expected: FAIL (module `@/lib/lsa/ads-api` not found).

- [ ] **Step 4: Implement `ads-api.ts`**

`src/lib/lsa/ads-api.ts`:

```ts
import { getAccessToken } from "./oauth";
import { isLsaConfigured } from "./oauth";
import type { LeadRecord, ConversationEntry, LeadRating } from "./ads-types";

export const GADS_API_VERSION = "v22";
const BASE = `https://googleads.googleapis.com/${GADS_API_VERSION}`;

export function isAdsReplyConfigured(): boolean {
  return isLsaConfigured() && !!process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
}

function mccId(): string {
  return (process.env.GOOGLE_LSA_MANAGER_CUSTOMER_ID ?? "").replace(/-/g, "");
}

async function adsHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return {
    Authorization: `Bearer ${token}`,
    "developer-token": process.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? "",
    "login-customer-id": mccId(),
    "Content-Type": "application/json",
  };
}

export function leadResourceName(customerId: string, googleLeadId: string): string {
  return `customers/${customerId}/localServicesLeads/${googleLeadId}`;
}

export function buildLeadsQuery(days: number): string {
  return [
    "SELECT",
    "  local_services_lead.resource_name,",
    "  local_services_lead.id,",
    "  local_services_lead.lead_type,",
    "  local_services_lead.lead_status,",
    "  local_services_lead.category_id,",
    "  local_services_lead.service_id,",
    "  local_services_lead.creation_date_time,",
    "  local_services_lead.contact_details.consumer_name,",
    "  local_services_lead.contact_details.phone_number,",
    "  local_services_lead.contact_details.email",
    "FROM local_services_lead",
    `WHERE local_services_lead.creation_date_time DURING LAST_${days}_DAYS`,
    "ORDER BY local_services_lead.creation_date_time DESC",
  ].join("\n");
}

export function buildConversationsQuery(leadResource: string): string {
  return [
    "SELECT",
    "  local_services_lead_conversation.id,",
    "  local_services_lead_conversation.local_services_lead,",
    "  local_services_lead_conversation.conversation_channel,",
    "  local_services_lead_conversation.participant_type,",
    "  local_services_lead_conversation.event_date_time,",
    "  local_services_lead_conversation.message_details.text",
    "FROM local_services_lead_conversation",
    `WHERE local_services_lead_conversation.local_services_lead = '${leadResource}'`,
    "ORDER BY local_services_lead_conversation.event_date_time ASC",
  ].join("\n");
}

type RawLead = {
  resourceName?: string;
  id?: string;
  leadType?: string;
  leadStatus?: string;
  categoryId?: string;
  serviceId?: string;
  creationDateTime?: string;
  contactDetails?: { consumerName?: string; phoneNumber?: string; email?: string };
};

export function parseLeadRow(row: unknown): LeadRecord {
  const l = ((row as { localServicesLead?: RawLead })?.localServicesLead ?? {}) as RawLead;
  return {
    googleLeadId: l.id ?? "",
    resourceName: l.resourceName ?? "",
    leadType: l.leadType ?? "",
    leadStatus: l.leadStatus ?? "",
    contactName: l.contactDetails?.consumerName ?? null,
    phone: l.contactDetails?.phoneNumber ?? null,
    categoryId: l.categoryId ?? null,
    serviceId: l.serviceId ?? null,
    createdAt: l.creationDateTime ?? null,
  };
}

type RawConv = {
  id?: string;
  localServicesLead?: string;
  conversationChannel?: string;
  participantType?: string;
  eventDateTime?: string;
  messageDetails?: { text?: string };
};

export function parseConversationRow(row: unknown): ConversationEntry {
  const c = ((row as { localServicesLeadConversation?: RawConv })?.localServicesLeadConversation ??
    {}) as RawConv;
  return {
    googleConversationId: c.id ?? "",
    leadResourceName: c.localServicesLead ?? "",
    channel: c.conversationChannel ?? "",
    participantType: c.participantType ?? "",
    eventAt: c.eventDateTime ?? null,
    text: c.messageDetails?.text ?? null,
  };
}

async function adsSearch(customerId: string, query: string): Promise<unknown[]> {
  const res = await fetch(`${BASE}/customers/${customerId}/googleAds:search`, {
    method: "POST",
    headers: await adsHeaders(),
    body: JSON.stringify({ query }),
  });
  if (!res.ok) {
    const text = await res.text();
    console.error(`[lsa-ads] search ${res.status} cust=${customerId} :: ${text.slice(0, 300)}`);
    throw new Error(`Google Ads search ${res.status}: ${text.slice(0, 200)}`);
  }
  const json = (await res.json()) as { results?: unknown[] };
  return json.results ?? [];
}

export async function searchLeads(customerId: string, days = 7): Promise<LeadRecord[]> {
  const rows = await adsSearch(customerId, buildLeadsQuery(days));
  return rows.map(parseLeadRow);
}

export async function searchLeadConversations(
  customerId: string,
  leadResource: string
): Promise<ConversationEntry[]> {
  const rows = await adsSearch(customerId, buildConversationsQuery(leadResource));
  return rows.map(parseConversationRow);
}

export async function appendLeadConversation(
  customerId: string,
  leadResource: string,
  text: string
): Promise<void> {
  const res = await fetch(
    `${BASE}/customers/${customerId}/localServices:appendLeadConversation`,
    {
      method: "POST",
      headers: await adsHeaders(),
      body: JSON.stringify({ conversations: [{ localServicesLead: leadResource, text }] }),
    }
  );
  if (!res.ok) {
    const t = await res.text();
    console.error(`[lsa-ads] append ${res.status} :: ${t.slice(0, 300)}`);
    throw new Error(`appendLeadConversation ${res.status}: ${t.slice(0, 200)}`);
  }
}

export async function provideLeadFeedback(
  customerId: string,
  leadResource: string,
  rating: LeadRating,
  reasonComment?: string
): Promise<void> {
  // NOTE: exact surveyAnswer / dissatisfied-reason enum values are confirmed
  // live in Step 6 before this path is trusted in the UI.
  const body =
    rating === "GOOD"
      ? { resourceName: leadResource, surveyAnswer: "SATISFIED" }
      : {
          resourceName: leadResource,
          surveyAnswer: "NOT_SATISFIED",
          surveyDissatisfied: {
            surveyDissatisfiedReason: "OTHER_DISSATISFIED_REASON",
            otherReasonComment: reasonComment ?? "Not a valid lead",
          },
        };
  const res = await fetch(
    `${BASE}/customers/${customerId}/localServices:provideLeadFeedback`,
    { method: "POST", headers: await adsHeaders(), body: JSON.stringify(body) }
  );
  if (!res.ok) {
    const t = await res.text();
    console.error(`[lsa-ads] feedback ${res.status} :: ${t.slice(0, 300)}`);
    throw new Error(`provideLeadFeedback ${res.status}: ${t.slice(0, 200)}`);
  }
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx jest src/lib/lsa/__tests__/ads-api.test.ts`
Expected: PASS (all pure-helper assertions).

- [ ] **Step 6: Live-verify GAQL field names + feedback enums against the test account**

This confirms the real API shapes (no blind guesses). Create a throwaway script `_tmp_lsa_probe.ts` in the repo root:

```ts
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });
import { searchLeads, searchLeadConversations, leadResourceName } from "@/lib/lsa/ads-api";

async function main() {
  const cust = process.argv[2]; // a real sub-account customer id (digits only)
  const leads = await searchLeads(cust, 30);
  console.log("leads:", leads.length, leads.slice(0, 2));
  const msg = leads.find((l) => l.leadType === "MESSAGE");
  if (msg) {
    const conv = await searchLeadConversations(cust, msg.resourceName);
    console.log("conversation entries:", conv.slice(0, 3));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
```

Run: `npx tsx _tmp_lsa_probe.ts <a-real-sub-account-customer-id>`
Expected: prints leads with populated `leadType`, `contactName`, `phone`, and (for a MESSAGE lead) conversation entries with `text`/`participantType`. **If any field comes back empty/mismatched, fix the field name in `buildLeadsQuery`/`parseLeadRow` (or the conversations equivalents) and re-run until the shapes are correct.** Also fetch `https://developers.google.com/google-ads/api/reference/rpc/v22/ProvideLeadFeedbackRequest` and confirm the `surveyAnswer` enum values used in `provideLeadFeedback`; correct them if they differ. Then delete the probe: `rm -f _tmp_lsa_probe.ts`.

- [ ] **Step 7: Commit**

```bash
git add src/lib/lsa/ads-types.ts src/lib/lsa/ads-api.ts src/lib/lsa/__tests__/ads-api.test.ts
git commit -m "feat(lsa): Google Ads v22 client for leads, replies, feedback"
```

---

## Task 3: Reply drafter — template selection + Haiku draft

**Files:**
- Create: `src/lib/lsa/reply-drafter.ts`
- Test: `src/lib/lsa/__tests__/reply-drafter.test.ts`

**Interfaces:**
- Produces:
  - `type TemplateVariant = "initial" | "afterHours" | "noPhone"`
  - `isAfterHours(now: Date, hours: { start: number; end: number } | null, timezone: string): boolean`
  - `selectTemplate(cfg: DrafterConfig, lead: { phone: string | null }, now: Date): { template: string; variant: TemplateVariant }`
  - `draftLeadReply(args: DraftArgs): Promise<string>`
  - Types `DrafterConfig` (`{ initialTemplate; afterHoursTemplate?; noPhoneTemplate?; businessHours?; timezone; businessInfo?; replyInstructions? }`), `DraftArgs` (`{ template; businessInfo?; replyInstructions?; leadMessage; contactName? }`).

- [ ] **Step 1: Write the failing test**

`src/lib/lsa/__tests__/reply-drafter.test.ts`:

```ts
import { isAfterHours, selectTemplate, draftLeadReply } from "@/lib/lsa/reply-drafter";

const cfg = {
  initialTemplate: "Hi {name}, thanks for reaching out!",
  afterHoursTemplate: "Thanks! We're closed now, we'll reply in the morning.",
  noPhoneTemplate: "Thanks! What's the best number to reach you?",
  businessHours: { start: 9, end: 17 },
  timezone: "America/New_York",
  businessInfo: "Acme Plumbing",
  replyInstructions: "Warm, concise.",
};

describe("template selection", () => {
  it("uses noPhone template when the lead has no phone", () => {
    const r = selectTemplate(cfg, { phone: null }, new Date("2026-09-05T14:00:00Z"));
    expect(r.variant).toBe("noPhone");
    expect(r.template).toBe(cfg.noPhoneTemplate);
  });

  it("uses afterHours template outside business hours", () => {
    // 03:00 UTC = 23:00 previous day ET → after hours
    const r = selectTemplate(cfg, { phone: "+1555" }, new Date("2026-09-05T03:00:00Z"));
    expect(r.variant).toBe("afterHours");
  });

  it("uses initial template during business hours with a phone", () => {
    // 16:00 UTC = 12:00 ET → open
    const r = selectTemplate(cfg, { phone: "+1555" }, new Date("2026-09-05T16:00:00Z"));
    expect(r.variant).toBe("initial");
  });

  it("isAfterHours returns false when no hours configured", () => {
    expect(isAfterHours(new Date(), null, "America/New_York")).toBe(false);
  });
});

describe("draftLeadReply fallback", () => {
  it("returns the raw template when ANTHROPIC_API_KEY is missing", async () => {
    const prev = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    const out = await draftLeadReply({
      template: "Hi there!",
      leadMessage: "Do you fix leaks?",
    });
    expect(out).toBe("Hi there!");
    if (prev) process.env.ANTHROPIC_API_KEY = prev;
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/lib/lsa/__tests__/reply-drafter.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `reply-drafter.ts`**

```ts
import Anthropic from "@anthropic-ai/sdk";

export type TemplateVariant = "initial" | "afterHours" | "noPhone";

export type DrafterConfig = {
  initialTemplate: string;
  afterHoursTemplate?: string | null;
  noPhoneTemplate?: string | null;
  businessHours?: { start: number; end: number } | null;
  timezone: string;
  businessInfo?: string | null;
  replyInstructions?: string | null;
};

export function isAfterHours(
  now: Date,
  hours: { start: number; end: number } | null | undefined,
  timezone: string
): boolean {
  if (!hours) return false;
  const hourStr = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    hour12: false,
    timeZone: timezone,
  }).format(now);
  const hour = Number(hourStr) % 24;
  return hour < hours.start || hour >= hours.end;
}

export function selectTemplate(
  cfg: DrafterConfig,
  lead: { phone: string | null },
  now: Date
): { template: string; variant: TemplateVariant } {
  if (!lead.phone && cfg.noPhoneTemplate) {
    return { template: cfg.noPhoneTemplate, variant: "noPhone" };
  }
  if (isAfterHours(now, cfg.businessHours ?? null, cfg.timezone) && cfg.afterHoursTemplate) {
    return { template: cfg.afterHoursTemplate, variant: "afterHours" };
  }
  return { template: cfg.initialTemplate, variant: "initial" };
}

export type DraftArgs = {
  template: string;
  businessInfo?: string | null;
  replyInstructions?: string | null;
  leadMessage: string;
  contactName?: string | null;
};

export async function draftLeadReply(args: DraftArgs): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || !args.leadMessage.trim()) return args.template;

  const prompt = [
    "You are drafting a short SMS-style reply to a Google Local Services Ads lead.",
    "Personalize the TEMPLATE minimally using the lead's message. Keep it to 1-2 sentences.",
    "Do NOT invent facts, prices, availability, or promises not in the business info.",
    "Return ONLY the reply text, no quotes or preamble.",
    args.businessInfo ? `\nBUSINESS INFO:\n${args.businessInfo}` : "",
    args.replyInstructions ? `\nSTYLE RULES:\n${args.replyInstructions}` : "",
    args.contactName ? `\nLEAD NAME: ${args.contactName}` : "",
    `\nTEMPLATE:\n${args.template}`,
    `\nLEAD MESSAGE:\n${args.leadMessage}`,
  ].join("\n");

  try {
    const client = new Anthropic({ apiKey });
    const res = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 300,
      messages: [{ role: "user", content: prompt }],
    });
    const text = res.content.find((b) => b.type === "text")?.text?.trim();
    return text && text.length > 0 ? text : args.template;
  } catch {
    return args.template; // never block a send on the drafter
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest src/lib/lsa/__tests__/reply-drafter.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/lsa/reply-drafter.ts src/lib/lsa/__tests__/reply-drafter.test.ts
git commit -m "feat(lsa): reply drafter with template selection + Haiku"
```

---

## Task 4: Follow-up state machine

**Files:**
- Create: `src/lib/lsa/followups.ts`
- Test: `src/lib/lsa/__tests__/followups.test.ts`

**Interfaces:**
- Produces:
  - `type FollowupStep = { delayMinutes: number; template: string }`
  - `parseFollowups(raw: unknown): FollowupStep[]`
  - `initialFollowupState(steps: FollowupStep[], from: Date): { nextFollowupAt: Date | null; followupIndex: number; sequenceComplete: boolean }`
  - `advanceFollowup(steps: FollowupStep[], currentIndex: number, from: Date): { templateToSend: string; followupIndex: number; nextFollowupAt: Date | null; sequenceComplete: boolean }`

Semantics: `followupIndex` counts follow-ups **sent**. `steps[i].delayMinutes` is the gap after the previous message. After the initial auto-reply, `initialFollowupState` schedules `steps[0]`. When a follow-up fires, `advanceFollowup` returns `steps[currentIndex].template`, increments the index, and schedules the next step or completes.

- [ ] **Step 1: Write the failing test**

`src/lib/lsa/__tests__/followups.test.ts`:

```ts
import { parseFollowups, initialFollowupState, advanceFollowup } from "@/lib/lsa/followups";

const steps = [
  { delayMinutes: 5, template: "Just checking in!" },
  { delayMinutes: 60, template: "Still here to help." },
];

describe("parseFollowups", () => {
  it("keeps valid steps and drops malformed ones", () => {
    const r = parseFollowups([
      { delayMinutes: 5, template: "a" },
      { delayMinutes: "x", template: "b" },
      { template: "c" },
      { delayMinutes: 10, template: "d" },
    ]);
    expect(r).toEqual([
      { delayMinutes: 5, template: "a" },
      { delayMinutes: 10, template: "d" },
    ]);
  });
  it("returns [] for non-arrays", () => {
    expect(parseFollowups(null)).toEqual([]);
    expect(parseFollowups("nope")).toEqual([]);
  });
});

describe("initialFollowupState", () => {
  it("schedules the first follow-up", () => {
    const from = new Date("2026-09-05T10:00:00Z");
    const s = initialFollowupState(steps, from);
    expect(s.followupIndex).toBe(0);
    expect(s.sequenceComplete).toBe(false);
    expect(s.nextFollowupAt?.toISOString()).toBe("2026-09-05T10:05:00.000Z");
  });
  it("completes immediately with no steps", () => {
    const s = initialFollowupState([], new Date());
    expect(s.sequenceComplete).toBe(true);
    expect(s.nextFollowupAt).toBeNull();
  });
});

describe("advanceFollowup", () => {
  it("sends step 0 then schedules step 1", () => {
    const from = new Date("2026-09-05T10:05:00Z");
    const r = advanceFollowup(steps, 0, from);
    expect(r.templateToSend).toBe("Just checking in!");
    expect(r.followupIndex).toBe(1);
    expect(r.sequenceComplete).toBe(false);
    expect(r.nextFollowupAt?.toISOString()).toBe("2026-09-05T11:05:00.000Z");
  });
  it("sends the last step and completes", () => {
    const r = advanceFollowup(steps, 1, new Date("2026-09-05T11:05:00Z"));
    expect(r.templateToSend).toBe("Still here to help.");
    expect(r.followupIndex).toBe(2);
    expect(r.sequenceComplete).toBe(true);
    expect(r.nextFollowupAt).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/lib/lsa/__tests__/followups.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `followups.ts`**

```ts
export type FollowupStep = { delayMinutes: number; template: string };

export function parseFollowups(raw: unknown): FollowupStep[] {
  if (!Array.isArray(raw)) return [];
  const out: FollowupStep[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === "object" &&
      typeof (item as FollowupStep).delayMinutes === "number" &&
      Number.isFinite((item as FollowupStep).delayMinutes) &&
      typeof (item as FollowupStep).template === "string" &&
      (item as FollowupStep).template.length > 0
    ) {
      out.push({
        delayMinutes: (item as FollowupStep).delayMinutes,
        template: (item as FollowupStep).template,
      });
    }
  }
  return out;
}

function addMinutes(from: Date, minutes: number): Date {
  return new Date(from.getTime() + minutes * 60_000);
}

export function initialFollowupState(
  steps: FollowupStep[],
  from: Date
): { nextFollowupAt: Date | null; followupIndex: number; sequenceComplete: boolean } {
  if (steps.length === 0) {
    return { nextFollowupAt: null, followupIndex: 0, sequenceComplete: true };
  }
  return {
    nextFollowupAt: addMinutes(from, steps[0].delayMinutes),
    followupIndex: 0,
    sequenceComplete: false,
  };
}

export function advanceFollowup(
  steps: FollowupStep[],
  currentIndex: number,
  from: Date
): {
  templateToSend: string;
  followupIndex: number;
  nextFollowupAt: Date | null;
  sequenceComplete: boolean;
} {
  const templateToSend = steps[currentIndex]?.template ?? "";
  const nextIndex = currentIndex + 1;
  if (nextIndex >= steps.length) {
    return { templateToSend, followupIndex: nextIndex, nextFollowupAt: null, sequenceComplete: true };
  }
  return {
    templateToSend,
    followupIndex: nextIndex,
    nextFollowupAt: addMinutes(from, steps[nextIndex].delayMinutes),
    sequenceComplete: false,
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest src/lib/lsa/__tests__/followups.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/lsa/followups.ts src/lib/lsa/__tests__/followups.test.ts
git commit -m "feat(lsa): follow-up sequence state machine"
```

---

## Task 5: Discord — add the `lsa-leads` channel

**Files:**
- Modify: `src/lib/notifications/discord.ts:1-7` (type) and `:30-37` (map)

**Interfaces:**
- Produces: `DiscordChannelKey` now includes `"lsa-leads"` → env `DISCORD_WEBHOOK_LSA_LEADS`.

- [ ] **Step 1: Add the channel key + env mapping**

In `src/lib/notifications/discord.ts`, add `| "lsa-leads"` to the `DiscordChannelKey` union, and add to `ENV_VAR_BY_CHANNEL`:

```ts
  "lsa-leads": "DISCORD_WEBHOOK_LSA_LEADS",
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS (the `Record<DiscordChannelKey, string>` type forces both edits; a missing map entry would fail here).

- [ ] **Step 3: Commit**

```bash
git add src/lib/notifications/discord.ts
git commit -m "feat(lsa): add lsa-leads Discord channel"
```

---

## Task 6: Automation config resolution + config server actions

**Files:**
- Create: `src/lib/lsa/automation-config.ts`
- Create: `src/actions/lsa-automation.ts` (config + account-listing actions only; inbox actions in Task 8)
- Test: `src/lib/lsa/__tests__/automation-config.test.ts`

**Interfaces:**
- Produces (lib):
  - `type FollowupStep` re-exported from `./followups`
  - `configToDrafterConfig(cfg: LsaAutomationConfig): DrafterConfig` — maps a Prisma row to the drafter's config shape (parses `followups`/`businessHours` JSON).
  - `parseBusinessHours(raw: unknown): { start: number; end: number } | null`
- Produces (actions):
  - `listLsaAccounts(): Promise<LsaAccountView[]>` — every LSA customer id known (from magnet clients with a non-empty `lsa_customer_id`) joined with its `LsaAutomationConfig` (if any) and linked project name.
  - `getLsaConfig(lsaCustomerId: string): Promise<LsaAutomationConfig | null>`
  - `upsertLsaConfig(input: LsaConfigInput): Promise<{ ok: true } | { error: string }>`
  - `toggleLsaAutomation(lsaCustomerId: string, enabled: boolean): Promise<{ ok: true } | { error: string }>`
  - Types: `LsaAccountView` (`{ lsaCustomerId; businessName; projectId: string | null; projectName: string | null; enabled: boolean; hasConfig: boolean }`), `LsaConfigInput`.

- [ ] **Step 1: Write the failing test for the pure mappers**

`src/lib/lsa/__tests__/automation-config.test.ts`:

```ts
import { parseBusinessHours, configToDrafterConfig } from "@/lib/lsa/automation-config";

describe("parseBusinessHours", () => {
  it("accepts valid hours", () => {
    expect(parseBusinessHours({ start: 9, end: 17 })).toEqual({ start: 9, end: 17 });
  });
  it("rejects malformed hours", () => {
    expect(parseBusinessHours(null)).toBeNull();
    expect(parseBusinessHours({ start: "9" })).toBeNull();
    expect(parseBusinessHours({ start: 9 })).toBeNull();
  });
});

describe("configToDrafterConfig", () => {
  it("maps a config row into the drafter shape", () => {
    const row = {
      initialTemplate: "Hi!",
      afterHoursTemplate: "Closed",
      noPhoneTemplate: "Number?",
      followups: [{ delayMinutes: 5, template: "ping" }],
      businessHours: { start: 8, end: 18 },
      timezone: "America/Chicago",
      businessInfo: "Acme",
      replyInstructions: "warm",
    } as never;
    const d = configToDrafterConfig(row);
    expect(d.initialTemplate).toBe("Hi!");
    expect(d.businessHours).toEqual({ start: 8, end: 18 });
    expect(d.timezone).toBe("America/Chicago");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/lib/lsa/__tests__/automation-config.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `automation-config.ts`**

```ts
import type { LsaAutomationConfig } from "@prisma/client";
import type { DrafterConfig } from "./reply-drafter";
import { parseFollowups } from "./followups";

export function parseBusinessHours(raw: unknown): { start: number; end: number } | null {
  if (raw && typeof raw === "object") {
    const r = raw as { start?: unknown; end?: unknown };
    if (typeof r.start === "number" && typeof r.end === "number") {
      return { start: r.start, end: r.end };
    }
  }
  return null;
}

export function configToDrafterConfig(cfg: LsaAutomationConfig): DrafterConfig {
  return {
    initialTemplate: cfg.initialTemplate,
    afterHoursTemplate: cfg.afterHoursTemplate,
    noPhoneTemplate: cfg.noPhoneTemplate,
    businessHours: parseBusinessHours(cfg.businessHours),
    timezone: cfg.timezone,
    businessInfo: cfg.businessInfo,
    replyInstructions: cfg.replyInstructions,
  };
}

export { parseFollowups };
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest src/lib/lsa/__tests__/automation-config.test.ts`
Expected: PASS.

- [ ] **Step 5: Implement the config server actions**

`src/actions/lsa-automation.ts`:

```ts
"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import { buildProjectLookup } from "@/lib/magnet/mapping";

const TOOLS_PATH = "/tools/lsa";

export type LsaAccountView = {
  lsaCustomerId: string;
  businessName: string;
  magnetClientId: number;
  projectId: string | null;
  projectName: string | null;
  enabled: boolean;
  hasConfig: boolean;
};

function splitIds(raw: string | null): string[] {
  return (raw ?? "").split(",").map((s) => s.trim()).filter((s) => s.length > 0);
}

export async function listLsaAccounts(): Promise<LsaAccountView[]> {
  await requireAdminOrManager();
  if (!isMagnetConfigured()) return [];

  const clients = await magnetQuery<{ id: number; business_name: string; lsa_customer_id: string | null }>(
    "SELECT id, business_name, lsa_customer_id FROM clients WHERE lsa_customer_id IS NOT NULL AND lsa_customer_id <> ''"
  );

  const configs = await prisma.lsaAutomationConfig.findMany();
  const configByCust = new Map(configs.map((c) => [c.lsaCustomerId, c]));
  const projectLookup = await buildProjectLookup(clients.map((c) => c.id));

  const rows: LsaAccountView[] = [];
  for (const c of clients) {
    const proj = projectLookup.get(c.id);
    for (const custId of splitIds(c.lsa_customer_id)) {
      const cfg = configByCust.get(custId);
      rows.push({
        lsaCustomerId: custId,
        businessName: c.business_name,
        magnetClientId: c.id,
        projectId: proj?.projectId ?? null,
        projectName: proj?.projectName ?? null,
        enabled: cfg?.enabled ?? false,
        hasConfig: !!cfg,
      });
    }
  }
  return rows;
}

export async function getLsaConfig(lsaCustomerId: string) {
  await requireAdminOrManager();
  return prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
}

const followupSchema = z.object({
  delayMinutes: z.number().int().positive(),
  template: z.string().trim().min(1),
});

const configSchema = z.object({
  lsaCustomerId: z.string().trim().min(1),
  businessName: z.string().trim().optional().nullable(),
  businessInfo: z.string().trim().optional().nullable(),
  replyInstructions: z.string().trim().optional().nullable(),
  initialTemplate: z.string().trim().min(1, "An initial reply template is required"),
  followups: z.array(followupSchema).max(4, "At most 4 follow-ups"),
  afterHoursTemplate: z.string().trim().optional().nullable(),
  noPhoneTemplate: z.string().trim().optional().nullable(),
  businessHours: z.object({ start: z.number().int().min(0).max(23), end: z.number().int().min(0).max(23) }).nullable(),
  timezone: z.string().trim().min(1),
  alertsEnabled: z.boolean(),
});

export type LsaConfigInput = z.infer<typeof configSchema>;

export async function upsertLsaConfig(input: LsaConfigInput): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const d = parsed.data;
  await prisma.lsaAutomationConfig.upsert({
    where: { lsaCustomerId: d.lsaCustomerId },
    create: {
      lsaCustomerId: d.lsaCustomerId,
      businessName: d.businessName ?? null,
      businessInfo: d.businessInfo ?? null,
      replyInstructions: d.replyInstructions ?? null,
      initialTemplate: d.initialTemplate,
      followups: d.followups,
      afterHoursTemplate: d.afterHoursTemplate ?? null,
      noPhoneTemplate: d.noPhoneTemplate ?? null,
      businessHours: d.businessHours ?? undefined,
      timezone: d.timezone,
      alertsEnabled: d.alertsEnabled,
    },
    update: {
      businessName: d.businessName ?? null,
      businessInfo: d.businessInfo ?? null,
      replyInstructions: d.replyInstructions ?? null,
      initialTemplate: d.initialTemplate,
      followups: d.followups,
      afterHoursTemplate: d.afterHoursTemplate ?? null,
      noPhoneTemplate: d.noPhoneTemplate ?? null,
      businessHours: d.businessHours ?? undefined,
      timezone: d.timezone,
      alertsEnabled: d.alertsEnabled,
    },
  });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}

export async function toggleLsaAutomation(
  lsaCustomerId: string,
  enabled: boolean
): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  const existing = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  if (!existing) return { error: "Configure the account before enabling it." };
  await prisma.lsaAutomationConfig.update({ where: { lsaCustomerId }, data: { enabled } });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}
```

- [ ] **Step 6: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS. (If `buildProjectLookup`'s return shape differs, adjust the `.get(c.id)` access to match `src/lib/magnet/mapping.ts`.)

- [ ] **Step 7: Commit**

```bash
git add src/lib/lsa/automation-config.ts src/actions/lsa-automation.ts src/lib/lsa/__tests__/automation-config.test.ts
git commit -m "feat(lsa): automation config resolution + admin config actions"
```

---

## Task 7: LSA scheduler ticks — poller + follow-up runner

**Files:**
- Create: `src/lib/lsa/scheduler.ts`
- Modify: `src/lib/scheduler.ts` (register two ticks)
- Test: `src/lib/lsa/__tests__/scheduler.test.ts`

**Interfaces:**
- Consumes: `searchLeads`, `searchLeadConversations`, `appendLeadConversation`, `leadResourceName`, `isAdsReplyConfigured` (Task 2); `draftLeadReply`, `selectTemplate` (Task 3); `initialFollowupState`, `advanceFollowup`, `parseFollowups` (Task 4); `configToDrafterConfig` (Task 6); `notifyDiscord` (Task 5); `prisma`.
- Produces:
  - `classifyLatestConsumerMessage(entries: ConversationEntry[]): { hasConsumerReplyAfterAdvertiser: boolean; latestConsumerText: string | null }` — pure helper deciding whether the lead has replied to us.
  - `tickLsaPoller(): Promise<{ ran: number; failed: number }>`
  - `tickLsaFollowups(): Promise<{ ran: number; failed: number }>`

- [ ] **Step 1: Write the failing test for the pure classifier**

`src/lib/lsa/__tests__/scheduler.test.ts`:

```ts
import { classifyLatestConsumerMessage } from "@/lib/lsa/scheduler";
import type { ConversationEntry } from "@/lib/lsa/ads-types";

function entry(p: Partial<ConversationEntry>): ConversationEntry {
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

describe("classifyLatestConsumerMessage", () => {
  it("detects a consumer reply after our advertiser message", () => {
    const r = classifyLatestConsumerMessage([
      entry({ participantType: "CONSUMER", eventAt: "2026-09-05T10:00:00Z", text: "Do you fix leaks?" }),
      entry({ participantType: "ADVERTISER", eventAt: "2026-09-05T10:01:00Z", text: "Hi!" }),
      entry({ participantType: "CONSUMER", eventAt: "2026-09-05T10:05:00Z", text: "Yes please" }),
    ]);
    expect(r.hasConsumerReplyAfterAdvertiser).toBe(true);
    expect(r.latestConsumerText).toBe("Yes please");
  });
  it("returns false when we haven't replied yet", () => {
    const r = classifyLatestConsumerMessage([
      entry({ participantType: "CONSUMER", eventAt: "2026-09-05T10:00:00Z", text: "Do you fix leaks?" }),
    ]);
    expect(r.hasConsumerReplyAfterAdvertiser).toBe(false);
    expect(r.latestConsumerText).toBe("Do you fix leaks?");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/lib/lsa/__tests__/scheduler.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/lib/lsa/scheduler.ts`**

```ts
import prisma from "@/lib/prisma";
import { LsaLeadStatus, LsaMessageDirection, LsaMessageSource } from "@prisma/client";
import type { ConversationEntry } from "./ads-types";
import {
  isAdsReplyConfigured,
  searchLeads,
  searchLeadConversations,
  appendLeadConversation,
  leadResourceName,
} from "./ads-api";
import { draftLeadReply, selectTemplate } from "./reply-drafter";
import { configToDrafterConfig, parseFollowups } from "./automation-config";
import { initialFollowupState, advanceFollowup } from "./followups";
import { notifyDiscord } from "@/lib/notifications/discord";

const BATCH = 50;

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

export async function tickLsaPoller(): Promise<{ ran: number; failed: number }> {
  if (!isAdsReplyConfigured()) return { ran: 0, failed: 0 };
  const configs = await prisma.lsaAutomationConfig.findMany({ where: { enabled: true } });
  let ran = 0;
  let failed = 0;

  for (const cfg of configs) {
    try {
      const leads = await searchLeads(cfg.lsaCustomerId, 7);
      for (const lead of leads) {
        if (lead.leadType !== "MESSAGE") continue;
        const existing = await prisma.lsaLead.findUnique({ where: { googleLeadId: lead.googleLeadId } });
        const resource = lead.resourceName || leadResourceName(cfg.lsaCustomerId, lead.googleLeadId);
        const convo = await searchLeadConversations(cfg.lsaCustomerId, resource);
        const { hasConsumerReplyAfterAdvertiser, latestConsumerText } =
          classifyLatestConsumerMessage(convo);

        if (!existing) {
          // NEW lead — draft + send the first reply.
          const drafter = configToDrafterConfig(cfg);
          const { template } = selectTemplate(drafter, { phone: lead.phone }, new Date());
          const reply = await draftLeadReply({
            template,
            businessInfo: cfg.businessInfo,
            replyInstructions: cfg.replyInstructions,
            leadMessage: latestConsumerText ?? "",
            contactName: lead.contactName,
          });
          await appendLeadConversation(cfg.lsaCustomerId, resource, reply);
          const fu = initialFollowupState(parseFollowups(cfg.followups), new Date());
          const row = await prisma.lsaLead.create({
            data: {
              googleLeadId: lead.googleLeadId,
              lsaCustomerId: cfg.lsaCustomerId,
              leadType: lead.leadType,
              contactName: lead.contactName,
              phone: lead.phone,
              categoryId: lead.categoryId,
              serviceId: lead.serviceId,
              status: LsaLeadStatus.NEW,
              leadCreatedAt: lead.createdAt ? new Date(lead.createdAt.replace(" ", "T")) : null,
              lastMessageAt: new Date(),
              nextFollowupAt: fu.nextFollowupAt,
              followupIndex: fu.followupIndex,
              sequenceComplete: fu.sequenceComplete,
            },
          });
          await prisma.lsaMessage.createMany({
            data: [
              ...(latestConsumerText
                ? [{ leadId: row.id, direction: LsaMessageDirection.INBOUND, source: LsaMessageSource.LEAD, body: latestConsumerText }]
                : []),
              { leadId: row.id, direction: LsaMessageDirection.OUTBOUND, source: LsaMessageSource.AUTO_REPLY, body: reply },
            ],
          });
          if (cfg.alertsEnabled) {
            await notifyDiscord("lsa-leads", {
              embeds: [{ title: `New LSA lead: ${lead.contactName ?? "Unknown"}`, description: latestConsumerText ?? "(no message)", color: 0x36d399 }],
            });
          }
          ran += 1;
        } else if (
          hasConsumerReplyAfterAdvertiser &&
          existing.status === LsaLeadStatus.NEW
        ) {
          // Lead replied — stop the sequence and alert.
          await prisma.lsaLead.update({
            where: { id: existing.id },
            data: { status: LsaLeadStatus.RESPONDED, nextFollowupAt: null, lastMessageAt: new Date() },
          });
          if (latestConsumerText) {
            await prisma.lsaMessage.create({
              data: { leadId: existing.id, direction: LsaMessageDirection.INBOUND, source: LsaMessageSource.LEAD, body: latestConsumerText },
            });
          }
          if (cfg.alertsEnabled) {
            await notifyDiscord("lsa-leads", {
              embeds: [{ title: `LSA lead replied: ${existing.contactName ?? "Unknown"}`, description: latestConsumerText ?? "", color: 0x18cfe3 }],
            });
          }
          ran += 1;
        }
      }
    } catch (err) {
      console.error(`[lsa-poller] failed for ${cfg.lsaCustomerId}:`, err instanceof Error ? err.message : err);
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
      if (step.templateToSend) {
        const resource = leadResourceName(lead.lsaCustomerId, lead.googleLeadId);
        const drafter = configToDrafterConfig(cfg);
        const reply = await draftLeadReply({
          template: step.templateToSend,
          businessInfo: cfg.businessInfo,
          replyInstructions: cfg.replyInstructions,
          leadMessage: "", // follow-ups don't personalize off a new message
          contactName: lead.contactName,
        });
        await appendLeadConversation(lead.lsaCustomerId, resource, reply);
        await prisma.lsaMessage.create({
          data: { leadId: lead.id, direction: LsaMessageDirection.OUTBOUND, source: LsaMessageSource.FOLLOWUP, body: reply },
        });
      }
      await prisma.lsaLead.update({
        where: { id: lead.id },
        data: {
          followupIndex: step.followupIndex,
          nextFollowupAt: step.nextFollowupAt,
          sequenceComplete: step.sequenceComplete,
          lastMessageAt: new Date(),
        },
      });
      ran += 1;
    } catch (err) {
      console.error(`[lsa-followups] failed for lead ${lead.id}:`, err instanceof Error ? err.message : err);
      // Advance nextFollowupAt off so a broken row doesn't wedge the tick.
      try {
        await prisma.lsaLead.update({ where: { id: lead.id }, data: { nextFollowupAt: null } });
      } catch {}
      failed += 1;
    }
  }
  return { ran, failed };
}
```

- [ ] **Step 4: Run the classifier test to verify it passes**

Run: `npx jest src/lib/lsa/__tests__/scheduler.test.ts`
Expected: PASS.

- [ ] **Step 5: Register the ticks in the global scheduler**

In `src/lib/scheduler.ts`, add the import near the other job imports:

```ts
import { tickLsaPoller, tickLsaFollowups } from "@/lib/lsa/scheduler";
```

Inside `startScheduler()`, after the automations tick block, add (mirror the skill-tick logging pattern):

```ts
  // LSA poller — every 2 minutes. Reads new message leads for enabled
  // accounts, auto-replies, and detects consumer replies.
  // Single-Railway-instance caveat: same as the other ticks.
  cron.schedule("*/2 * * * *", async () => {
    try {
      const { ran, failed } = await tickLsaPoller();
      if (ran > 0 || failed > 0) console.log(`[scheduler] lsa poller: ${ran} handled, ${failed} failed`);
    } catch (err) {
      console.error("[scheduler] lsa poller crashed:", err);
    }
  });

  // LSA follow-ups — every minute. Sends due follow-ups for leads that
  // haven't replied.
  cron.schedule("* * * * *", async () => {
    try {
      const { ran, failed } = await tickLsaFollowups();
      if (ran > 0 || failed > 0) console.log(`[scheduler] lsa follow-ups: ${ran} sent, ${failed} failed`);
    } catch (err) {
      console.error("[scheduler] lsa follow-ups crashed:", err);
    }
  });
```

- [ ] **Step 6: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/lib/lsa/scheduler.ts src/lib/scheduler.ts src/lib/lsa/__tests__/scheduler.test.ts
git commit -m "feat(lsa): poller + follow-up cron ticks"
```

---

## Task 8: Project-scoped inbox + lead-action server actions

**Files:**
- Modify: `src/actions/lsa-automation.ts` (append inbox actions + `requireProjectLsaCustomerId`)

**Interfaces:**
- Consumes: `resolveMagnetClient` from `@/lib/magnet/mapping`; `appendLeadConversation`, `provideLeadFeedback`, `leadResourceName` (Task 2); `requireProjectMembership` from `@/lib/agents/auth`.
- Produces:
  - `listProjectLsaLeads(projectId: string): Promise<LsaLeadListItem[]>`
  - `getLsaLeadThread(projectId: string, leadId: string): Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] }>`
  - `sendLsaManualReply(projectId: string, leadId: string, text: string): Promise<{ ok: true } | { error: string }>`
  - `markLsaLead(projectId: string, leadId: string, status: "BOOKED" | "ARCHIVED" | "NEW"): Promise<{ ok: true } | { error: string }>`
  - `submitLsaLeadFeedback(projectId: string, leadId: string, rating: "GOOD" | "BAD", reason?: string): Promise<{ ok: true } | { error: string }>`
  - Types: `LsaLeadListItem`, `LsaThreadMessage`.

- [ ] **Step 1: Append the private resolver + inbox actions to `src/actions/lsa-automation.ts`**

```ts
import { requireProjectMembership } from "@/lib/agents/auth";
import { resolveMagnetClient } from "@/lib/magnet/mapping";
import { appendLeadConversation, provideLeadFeedback, leadResourceName } from "@/lib/lsa/ads-api";
import { LsaLeadStatus, LsaMessageDirection, LsaMessageSource } from "@prisma/client";

// Re-derives the project's LSA customer id(s) server-side (never trust the
// client). Mirrors requireProjectLocationId in src/actions/crm.ts.
async function requireProjectLsaCustomerIds(projectId: string): Promise<string[]> {
  await requireProjectMembership(projectId); // throws for non-members / CLIENT-of-other-project
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, magnetClientId: true },
  });
  if (!project) throw new Error("Project not found");
  const resolved = await resolveMagnetClient(project);
  if (!resolved.linked || !resolved.client?.lsa_customer_id) {
    throw new Error("This project has no linked LSA account.");
  }
  return resolved.client.lsa_customer_id.split(",").map((s) => s.trim()).filter(Boolean);
}

export type LsaLeadListItem = {
  id: string;
  googleLeadId: string;
  contactName: string | null;
  phone: string | null;
  status: LsaLeadStatus;
  lastMessageAt: string | null;
  feedbackSubmitted: boolean;
};

export type LsaThreadMessage = {
  id: string;
  direction: LsaMessageDirection;
  source: LsaMessageSource;
  body: string;
  sentAt: string;
};

export async function listProjectLsaLeads(projectId: string): Promise<LsaLeadListItem[]> {
  const custIds = await requireProjectLsaCustomerIds(projectId);
  const leads = await prisma.lsaLead.findMany({
    where: { lsaCustomerId: { in: custIds } },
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

async function loadOwnedLead(projectId: string, leadId: string) {
  const custIds = await requireProjectLsaCustomerIds(projectId);
  const lead = await prisma.lsaLead.findUnique({ where: { id: leadId } });
  if (!lead || !custIds.includes(lead.lsaCustomerId)) throw new Error("Lead not found for this project");
  return lead;
}

export async function getLsaLeadThread(projectId: string, leadId: string) {
  const lead = await loadOwnedLead(projectId, leadId);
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
    } satisfies LsaLeadListItem,
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      source: m.source,
      body: m.body,
      sentAt: m.sentAt.toISOString(),
    })) satisfies LsaThreadMessage[],
  };
}

export async function sendLsaManualReply(
  projectId: string,
  leadId: string,
  text: string
): Promise<{ ok: true } | { error: string }> {
  const body = text.trim();
  if (!body) return { error: "Message is empty" };
  const lead = await loadOwnedLead(projectId, leadId);
  try {
    await appendLeadConversation(lead.lsaCustomerId, leadResourceName(lead.lsaCustomerId, lead.googleLeadId), body);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Send failed" };
  }
  await prisma.lsaMessage.create({
    data: { leadId, direction: LsaMessageDirection.OUTBOUND, source: LsaMessageSource.MANUAL, body },
  });
  await prisma.lsaLead.update({ where: { id: leadId }, data: { lastMessageAt: new Date() } });
  revalidatePath(`/projects/${projectId}`);
  return { ok: true };
}

export async function markLsaLead(
  projectId: string,
  leadId: string,
  status: "BOOKED" | "ARCHIVED" | "NEW"
): Promise<{ ok: true } | { error: string }> {
  await loadOwnedLead(projectId, leadId);
  // Internal-only status — NOT written to Google (lead_status is read-only).
  await prisma.lsaLead.update({
    where: { id: leadId },
    data: {
      status: LsaLeadStatus[status],
      ...(status === "BOOKED" || status === "ARCHIVED"
        ? { nextFollowupAt: null, sequenceComplete: true }
        : {}),
    },
  });
  revalidatePath(`/projects/${projectId}`);
  return { ok: true };
}

export async function submitLsaLeadFeedback(
  projectId: string,
  leadId: string,
  rating: "GOOD" | "BAD",
  reason?: string
): Promise<{ ok: true } | { error: string }> {
  const lead = await loadOwnedLead(projectId, leadId);
  try {
    await provideLeadFeedback(
      lead.lsaCustomerId,
      leadResourceName(lead.lsaCustomerId, lead.googleLeadId),
      rating,
      reason
    );
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Feedback failed" };
  }
  await prisma.lsaLead.update({ where: { id: leadId }, data: { feedbackSubmitted: true, rating } });
  revalidatePath(`/projects/${projectId}`);
  return { ok: true };
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS. (If `resolveMagnetClient`'s returned client field isn't `lsa_customer_id`, adjust to the actual `MagnetClient` field from `src/lib/magnet/types.ts`.)

- [ ] **Step 3: Commit**

```bash
git add src/actions/lsa-automation.ts
git commit -m "feat(lsa): project-scoped inbox, manual reply, mark, feedback actions"
```

---

## Task 9: Sidebar — "Tools" group

**Files:**
- Modify: `src/components/shared/sidebar.tsx`

**Interfaces:**
- Consumes: `isAdminOrManager` flag (`sidebar.tsx:165`), `SectionLabel`, `NavItem`, lucide icons.

- [ ] **Step 1: Add the group data array**

Near the other item arrays (e.g. after `settingsItems`, ~`sidebar.tsx:282`), add (import a suitable lucide icon such as `Megaphone` at the icon import block ~`sidebar.tsx:7-33`):

```ts
  const toolsItems: NavItemDef[] = isAdminOrManager
    ? [{ title: "LSA Automation", href: "/tools/lsa", icon: Megaphone }]
    : [];
```

- [ ] **Step 2: Render the group (expanded) in `NavContent`**

Mirror the plain Analytics group (`sidebar.tsx:356-374`). Add, after the Analytics group block:

```tsx
        {toolsItems.length > 0 && (
          <>
            <SectionLabel>Tools</SectionLabel>
            <div className="space-y-1">
              {toolsItems.map((item) => (
                <NavItem key={item.href} item={item} pathname={pathname} />
              ))}
            </div>
          </>
        )}
```

(Match the exact `NavItem` prop signature used by the Analytics block in this file.)

- [ ] **Step 3: Render the group (collapsed) in `CollapsedNav`**

Mirror the `analyticsItems.map(... collapsed)` block (`sidebar.tsx:517-549`):

```tsx
        {toolsItems.map((item) => (
          <NavItem key={item.href} item={item} pathname={pathname} collapsed />
        ))}
```

- [ ] **Step 4: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/shared/sidebar.tsx
git commit -m "feat(lsa): Tools sidebar group with LSA Automation"
```

---

## Task 10: Tools → LSA Automation page

**Files:**
- Create: `src/app/(dashboard)/tools/lsa/page.tsx`
- Create: `src/components/tools/lsa/LsaAutomationView.tsx`

**Interfaces:**
- Consumes: `listLsaAccounts`, `getLsaConfig`, `upsertLsaConfig`, `toggleLsaAutomation` (Task 6).

- [ ] **Step 1: Create the page (RSC, admin-gated)**

`src/app/(dashboard)/tools/lsa/page.tsx`:

```tsx
import { requireAdminOrManager } from "@/lib/agents/auth";
import { listLsaAccounts } from "@/actions/lsa-automation";
import { LsaAutomationView } from "@/components/tools/lsa/LsaAutomationView";

export const dynamic = "force-dynamic";

export default async function LsaAutomationPage() {
  await requireAdminOrManager();
  const accounts = await listLsaAccounts();
  return (
    <div className="p-4 sm:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">LSA Automation</h1>
        <p className="text-sm text-muted-foreground">
          Auto-reply to Google Local Services message leads. Enable per client and configure the reply + follow-up sequence.
        </p>
      </div>
      <LsaAutomationView accounts={accounts} />
    </div>
  );
}
```

- [ ] **Step 2: Create the client view (table + config editor)**

`src/components/tools/lsa/LsaAutomationView.tsx` — a client component that renders the accounts table with an enable Switch and a "Configure" button opening a dialog bound to `getLsaConfig`/`upsertLsaConfig`. Use existing shadcn primitives (`@/components/ui/{card,button,switch,dialog,input,textarea,label}`). Full implementation:

```tsx
"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  getLsaConfig, upsertLsaConfig, toggleLsaAutomation, type LsaAccountView, type LsaConfigInput,
} from "@/actions/lsa-automation";

type Followup = { delayMinutes: number; template: string };

export function LsaAutomationView({ accounts }: { accounts: LsaAccountView[] }) {
  const [rows, setRows] = useState(accounts);
  const [editing, setEditing] = useState<LsaAccountView | null>(null);
  const [pending, startTransition] = useTransition();

  function onToggle(row: LsaAccountView, next: boolean) {
    startTransition(async () => {
      const res = await toggleLsaAutomation(row.lsaCustomerId, next);
      if ("error" in res) {
        toast.error(res.error);
      } else {
        setRows((rs) => rs.map((r) => (r.lsaCustomerId === row.lsaCustomerId ? { ...r, enabled: next } : r)));
        toast.success(next ? "Automation enabled" : "Automation disabled");
      }
    });
  }

  return (
    <Card className="p-0 overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="text-left p-3">Client</th>
            <th className="text-left p-3">LSA customer ID</th>
            <th className="text-left p-3">Project</th>
            <th className="text-left p-3">Enabled</th>
            <th className="p-3" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.lsaCustomerId} className="border-t border-border/60">
              <td className="p-3 font-medium">{row.businessName}</td>
              <td className="p-3 tabular-nums text-muted-foreground">{row.lsaCustomerId}</td>
              <td className="p-3 text-muted-foreground">{row.projectName ?? "—"}</td>
              <td className="p-3">
                <Switch checked={row.enabled} disabled={pending || !row.hasConfig} onCheckedChange={(v) => onToggle(row, v)} />
                {!row.hasConfig && <span className="ml-2 text-xs text-muted-foreground">configure first</span>}
              </td>
              <td className="p-3 text-right">
                <Button size="sm" variant="outline" onClick={() => setEditing(row)}>Configure</Button>
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">No LSA accounts found. Link an LSA customer ID to a client first.</td></tr>
          )}
        </tbody>
      </table>
      {editing && (
        <ConfigDialog
          account={editing}
          onClose={() => setEditing(null)}
          onSaved={() => setRows((rs) => rs.map((r) => (r.lsaCustomerId === editing.lsaCustomerId ? { ...r, hasConfig: true } : r)))}
        />
      )}
    </Card>
  );
}

function ConfigDialog({ account, onClose, onSaved }: { account: LsaAccountView; onClose: () => void; onSaved: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const [initialTemplate, setInitialTemplate] = useState("");
  const [afterHoursTemplate, setAfterHours] = useState("");
  const [noPhoneTemplate, setNoPhone] = useState("");
  const [businessInfo, setBusinessInfo] = useState("");
  const [replyInstructions, setReplyInstructions] = useState("");
  const [timezone, setTimezone] = useState("America/New_York");
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [pending, startTransition] = useTransition();

  // Lazy-load existing config once.
  if (!loaded) {
    setLoaded(true);
    startTransition(async () => {
      const cfg = await getLsaConfig(account.lsaCustomerId);
      if (cfg) {
        setInitialTemplate(cfg.initialTemplate);
        setAfterHours(cfg.afterHoursTemplate ?? "");
        setNoPhone(cfg.noPhoneTemplate ?? "");
        setBusinessInfo(cfg.businessInfo ?? "");
        setReplyInstructions(cfg.replyInstructions ?? "");
        setTimezone(cfg.timezone);
        setFollowups(Array.isArray(cfg.followups) ? (cfg.followups as Followup[]) : []);
      } else {
        setInitialTemplate("Hi {name}, thanks for reaching out! When's a good time to talk?");
      }
    });
  }

  function save() {
    const input: LsaConfigInput = {
      lsaCustomerId: account.lsaCustomerId,
      businessName: account.businessName,
      businessInfo, replyInstructions,
      initialTemplate,
      followups,
      afterHoursTemplate, noPhoneTemplate,
      businessHours: { start: 9, end: 17 },
      timezone,
      alertsEnabled: true,
    };
    startTransition(async () => {
      const res = await upsertLsaConfig(input);
      if ("error" in res) { toast.error(res.error); return; }
      toast.success("Saved");
      onSaved();
      onClose();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{account.businessName} — LSA config</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label>Initial reply template</Label><Textarea value={initialTemplate} onChange={(e) => setInitialTemplate(e.target.value)} rows={2} /></div>
          <div><Label>After-hours template</Label><Textarea value={afterHoursTemplate} onChange={(e) => setAfterHours(e.target.value)} rows={2} /></div>
          <div><Label>No-phone template</Label><Textarea value={noPhoneTemplate} onChange={(e) => setNoPhone(e.target.value)} rows={2} /></div>
          <div><Label>Business info (for AI drafting)</Label><Textarea value={businessInfo} onChange={(e) => setBusinessInfo(e.target.value)} rows={2} /></div>
          <div><Label>Reply style rules</Label><Textarea value={replyInstructions} onChange={(e) => setReplyInstructions(e.target.value)} rows={2} /></div>
          <div><Label>Timezone</Label><Input value={timezone} onChange={(e) => setTimezone(e.target.value)} /></div>
          <div>
            <Label>Follow-ups (max 4)</Label>
            {followups.map((f, i) => (
              <div key={i} className="flex gap-2 mt-2">
                <Input type="number" className="w-28" value={f.delayMinutes} onChange={(e) => setFollowups((fs) => fs.map((x, j) => j === i ? { ...x, delayMinutes: Number(e.target.value) } : x))} placeholder="mins" />
                <Input value={f.template} onChange={(e) => setFollowups((fs) => fs.map((x, j) => j === i ? { ...x, template: e.target.value } : x))} placeholder="Follow-up message" />
                <Button variant="ghost" size="sm" onClick={() => setFollowups((fs) => fs.filter((_, j) => j !== i))}>✕</Button>
              </div>
            ))}
            {followups.length < 4 && (
              <Button variant="outline" size="sm" className="mt-2" onClick={() => setFollowups((fs) => [...fs, { delayMinutes: 60, template: "" }])}>Add follow-up</Button>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={pending}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 3: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: PASS. (Verify the shadcn primitive import paths match this repo, e.g. `@/components/ui/switch`; adjust if a component doesn't exist — fall back to a checkbox.)

- [ ] **Step 4: Commit**

```bash
git add "src/app/(dashboard)/tools/lsa/page.tsx" src/components/tools/lsa/LsaAutomationView.tsx
git commit -m "feat(lsa): Tools LSA Automation config page"
```

---

## Task 11: Per-project LSA inbox tab

**Files:**
- Modify: `src/app/(dashboard)/projects/[projectId]/page.tsx` (compute + pass `lsaLinked` prop)
- Modify: `src/components/project/project-page-tabs.tsx` (gated "LSA" tab + content)
- Create: `src/components/project/project-lsa/ProjectLsaTab.tsx`

**Interfaces:**
- Consumes: `listProjectLsaLeads`, `getLsaLeadThread`, `sendLsaManualReply`, `markLsaLead`, `submitLsaLeadFeedback` (Task 8).
- Produces: a `lsaLinked: boolean` prop on `ProjectPageTabs`.

- [ ] **Step 1: Compute `lsaLinked` in the project server component**

In `src/app/(dashboard)/projects/[projectId]/page.tsx`, after the project + magnet resolution already present, derive whether the project's magnet client has an LSA id, and pass it. Add near the other `ProjectPageTabs` props (~`page.tsx:161`):

```tsx
lsaLinked={lsaLinked}
```

Where `lsaLinked` is computed from the resolved magnet client:

```tsx
// After resolveMagnetClient(project) — reuse the existing resolution if present,
// else resolve here:
const magnet = await resolveMagnetClient({ id: project.id, name: project.name, magnetClientId: project.magnetClientId });
const lsaLinked = !!(magnet.linked && magnet.client?.lsa_customer_id?.trim());
```

(Import `resolveMagnetClient` from `@/lib/magnet/mapping` if not already imported. If the page already resolves the magnet client for the Analytics button, reuse that value instead of re-resolving.)

- [ ] **Step 2: Add the gated tab to `project-page-tabs.tsx`**

- Add `"lsa"` to the `Tab` union (`:29`) and to `validTabs` (`:121-132`).
- Add the prop to the component's props type: `lsaLinked: boolean;`.
- Add the tab entry in the tab array (`:339-352`), mirroring the `crm` gating:

```tsx
...(lsaLinked ? [{ id: "lsa" as Tab, label: "LSA", Icon: Megaphone }] : []),
```

(Import `Megaphone` from `lucide-react` in this file.)

- Add the content block near the `crm` content (`:406-413`):

```tsx
{tab === "lsa" && lsaLinked && <ProjectLsaTab projectId={projectId} />}
```

(Import `ProjectLsaTab` at the top.)

- [ ] **Step 3: Create `ProjectLsaTab.tsx` (two-pane inbox, polling)**

`src/components/project/project-lsa/ProjectLsaTab.tsx` — mirror `ProjectMessagesPanel` structure (list + thread + composer, `setInterval` polling gated by `document.visibilityState`). Full implementation:

```tsx
"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  listProjectLsaLeads, getLsaLeadThread, sendLsaManualReply, markLsaLead, submitLsaLeadFeedback,
  type LsaLeadListItem, type LsaThreadMessage,
} from "@/actions/lsa-automation";

const LIST_POLL_MS = 30_000;
const THREAD_POLL_MS = 10_000;

export function ProjectLsaTab({ projectId }: { projectId: string }) {
  const [leads, setLeads] = useState<LsaLeadListItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    try {
      const rows = await listProjectLsaLeads(projectId);
      setLeads(rows);
      setActiveId((cur) => cur ?? rows[0]?.id ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load leads");
    }
  }, [projectId]);

  useEffect(() => { void loadList(); }, [loadList]);
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") void loadList(); }, LIST_POLL_MS);
    return () => clearInterval(t);
  }, [loadList]);

  if (error) return <div className="p-6 text-sm text-destructive">{error}</div>;

  return (
    <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] gap-0 border border-border/60 rounded-xl overflow-hidden min-h-[480px]">
      <div className="border-r border-border/60 overflow-y-auto max-h-[70vh]">
        {leads.map((l) => (
          <button key={l.id} onClick={() => setActiveId(l.id)}
            className={`w-full text-left p-3 border-b border-border/40 ${activeId === l.id ? "bg-muted/60" : ""}`}>
            <div className="font-medium text-sm">{l.contactName ?? "Unknown"}</div>
            <div className="text-xs text-muted-foreground">{l.phone ?? "no phone"} · {l.status}</div>
          </button>
        ))}
        {leads.length === 0 && <div className="p-6 text-center text-sm text-muted-foreground">No LSA leads yet.</div>}
      </div>
      {activeId ? <LeadThread projectId={projectId} leadId={activeId} onChanged={loadList} /> : <div className="p-6 text-sm text-muted-foreground">Select a lead.</div>}
    </div>
  );
}

function LeadThread({ projectId, leadId, onChanged }: { projectId: string; leadId: string; onChanged: () => void }) {
  const [lead, setLead] = useState<LsaLeadListItem | null>(null);
  const [messages, setMessages] = useState<LsaThreadMessage[]>([]);
  const [body, setBody] = useState("");
  const [pending, startTransition] = useTransition();
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const t = await getLsaLeadThread(projectId, leadId);
    setLead(t.lead);
    setMessages(t.messages);
  }, [projectId, leadId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, THREAD_POLL_MS);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => { endRef.current?.scrollIntoView(); }, [messages.length]);

  function send() {
    const text = body.trim();
    if (!text) return;
    startTransition(async () => {
      const res = await sendLsaManualReply(projectId, leadId, text);
      if ("error" in res) { toast.error(res.error); return; }
      setBody("");
      await load();
    });
  }

  function mark(status: "BOOKED" | "ARCHIVED") {
    startTransition(async () => {
      const res = await markLsaLead(projectId, leadId, status);
      if ("error" in res) { toast.error(res.error); return; }
      toast.success(`Marked ${status.toLowerCase()}`);
      await load(); onChanged();
    });
  }

  function feedback(rating: "GOOD" | "BAD") {
    startTransition(async () => {
      const res = await submitLsaLeadFeedback(projectId, leadId, rating);
      if ("error" in res) { toast.error(res.error); return; }
      toast.success("Feedback submitted to Google");
      await load();
    });
  }

  return (
    <div className="flex flex-col max-h-[70vh]">
      <div className="flex items-center justify-between p-3 border-b border-border/60">
        <div className="text-sm font-medium">{lead?.contactName ?? "Lead"} <span className="text-xs text-muted-foreground">· {lead?.status}</span></div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={pending} onClick={() => mark("BOOKED")}>Booked</Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => mark("ARCHIVED")}>Archive</Button>
          <Button size="sm" variant="outline" disabled={pending || lead?.feedbackSubmitted} onClick={() => feedback("GOOD")}>Rate good</Button>
          <Button size="sm" variant="outline" disabled={pending || lead?.feedbackSubmitted} onClick={() => feedback("BAD")}>Rate bad</Button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {messages.map((m) => (
          <div key={m.id} className={`max-w-[75%] rounded-lg px-3 py-2 text-sm ${m.direction === "OUTBOUND" ? "ml-auto bg-primary/15" : "bg-muted"}`}>
            <div>{m.body}</div>
            <div className="text-[10px] text-muted-foreground mt-1">{m.source.toLowerCase()} · {new Date(m.sentAt).toLocaleString()}</div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="p-3 border-t border-border/60 flex gap-2">
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={2} placeholder="Type a reply…"
          onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") send(); }} />
        <Button onClick={send} disabled={pending}>Send</Button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add "src/app/(dashboard)/projects/[projectId]/page.tsx" src/components/project/project-page-tabs.tsx src/components/project/project-lsa/ProjectLsaTab.tsx
git commit -m "feat(lsa): per-project LSA inbox tab"
```

---

## Task 12: Docs — CLAUDE.md env + architecture

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Add the env var**

In the Discord block (`CLAUDE.md:538-555`), add:

```
# Discord webhook for new/replied LSA leads. Missing = silent no-op.
DISCORD_WEBHOOK_LSA_LEADS="https://discord.com/api/webhooks/..."
```

And under the LSA env block (`CLAUDE.md:481-487`), uncomment/confirm `GOOGLE_ADS_DEVELOPER_TOKEN` is documented as **required for LSA auto-reply** (the Google Ads API write path), distinct from the read-only Local Services API.

- [ ] **Step 2: Add an architecture section**

Add a new "### LSA Auto-Reply" section under the Analytics/LSA area summarizing: the v22 client (`src/lib/lsa/ads-api.ts`), the two cron ticks, the three models, the Tools page + per-project tab, the auto-send-with-guardrails model, and the "booked/archived is internal-only, feedback/reply write to Google" facts. Keep it to ~10 lines matching the file's style.

- [ ] **Step 3: Full test + typecheck sweep**

Run: `npx jest src/lib/lsa && npx tsc --noEmit && npm run lint`
Expected: all PASS.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(lsa): env vars + auto-reply architecture"
```

---

## Post-implementation (manual, with the user)

These are NOT plan steps — they need the live account + the user:

1. **Set `GOOGLE_ADS_DEVELOPER_TOKEN` + `DISCORD_WEBHOOK_LSA_LEADS`** in `.env` and Railway (developer token already confirmed working).
2. **Browser verification** (user runs `npm run dev`): the Tools → LSA Automation page renders, a config saves, the toggle enables; the per-project LSA tab appears for an LSA-linked project. Verify **both light and dark mode** (design guardrail).
3. **Pilot the test client**: enable one account, confirm the poller sends a first reply on a real/staged message lead, a follow-up fires, a consumer reply stops the sequence, and Discord alerts arrive.
4. **Watch the 15k/day quota** as more accounts are enabled; widen the poll interval if needed.

## Self-Review (completed)

- **Spec coverage:** auto-reply (Task 7) · follow-ups (Tasks 4, 7) · per-client config on Tools page (Tasks 6, 10) · per-project inbox (Tasks 8, 11) · alerts (Tasks 5, 7) · manual mark booked/archived + feedback (Task 8, 11) · auto-send + guardrails (Task 7 gating + enable toggle) · all-API Haiku (Task 3) · off-by-default per-client toggle (Task 6) · new Tools nav group (Task 9) · booked/archived internal-only + provideLeadFeedback write (Global Constraints, Tasks 2, 8). All spec sections map to a task.
- **Placeholder scan:** the two live-verification steps (Task 2 Step 6 GAQL field names; feedback enum values) are deliberate real-API checks, not placeholders — they carry runnable commands + a concrete fix instruction.
- **Type consistency:** `LsaLeadListItem` / `LsaThreadMessage` produced in Task 8 are consumed in Task 11; `LsaConfigInput` produced in Task 6 consumed in Task 10; `ConversationEntry` (Task 2) consumed in Task 7; enum names (`LsaLeadStatus`, `LsaMessageDirection`, `LsaMessageSource`) consistent across Tasks 1, 7, 8.
