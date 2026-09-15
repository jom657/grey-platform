# LSA WhatsApp Lead Alerts + Tabbed Config — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an LSA message-lead event occurs, post a notification into that client's WhatsApp group; and reorganize the per-client LSA config dialog into three tabs (Message Lead · Auto-Rate · Notifications), with the Auto-Rate tab staged (settings persist, logic not wired).

**Architecture:** A single choke-point helper `notifyLeadEvent` is called from the four points in `sync.ts`/`scheduler.ts` that already detect each event inside once-only guards (so no dedup columns are needed). It reads a new `notifyWhatsapp` JSON on `LsaAutomationConfig`, resolves `lsaCustomerId → projectId` via the magnet DB, formats a no-PII body, and sends through the existing `sendSystemMessageToProject` (whapi-gated, silent no-op in dev). The config dialog is wrapped in shadcn `Tabs`; new persist-only Auto-Rate fields ride on the same config upsert.

**Tech Stack:** Next.js 16 / React 19 / TypeScript (strict), Prisma 7 + PostgreSQL, shadcn/ui + Tailwind v4, jest, `pg` (magnet DB), existing WhatsApp send surface (`src/lib/whatsapp/agent-send.ts`).

## Global Constraints

- Spec: `docs/superpowers/specs/2026-09-10-lsa-whatsapp-alerts-and-tabbed-config-design.md`.
- **Tier A only** — message leads only. No customer name/phone (redacted), no location (`LsaLead` has no such column), no call-lead features.
- All new toggles **default false** (opt-in) → zero behavior change until an admin turns them on.
- WhatsApp send goes **only** through `sendSystemMessageToProject({ projectId, body })` — never call the provider directly. It is whapi-gated (`WHATSAPP_PROVIDER=whapi`), so it is a **silent no-op in local baileys dev**.
- `notifyLeadEvent` must **never throw** to its caller — swallow + log `[lsa-notify] …`. A failed alert must not break ingestion or replies.
- Auto-Rate controls are **persist-only**: the master "Enable Auto-Rate" toggle is rendered **disabled** with a "Coming soon" badge + a "not live yet" banner. No code may make auto-rating actually run.
- Prisma migration: author SQL via `npx prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script` then `npx prisma migrate deploy` (interactive `migrate dev` is unusable in this shell). DB is shared dev+prod — additive columns only.
- TypeScript strict; `@/*` → `src/*`; PascalCase components, camelCase functions, kebab-case other files.
- Commit trailer on every commit: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. Commit prefix `feat(lsa):` / `refactor(lsa):`.
- Run a single jest file with `npx jest <path>`; type-check with `npx tsc --noEmit`.

---

### Task 1: Config schema + migration

**Files:**
- Modify: `prisma/schema.prisma` (model `LsaAutomationConfig`)
- Create (generated): `prisma/migrations/<timestamp>_lsa_whatsapp_alerts_autorate/migration.sql`

**Interfaces:**
- Produces: five new columns on `LsaAutomationConfig` — `notifyWhatsapp Json?`, `rateInstructions String? @db.Text`, `autoRateEnabled Boolean @default(false)`, `rateMessageAnalysis Boolean @default(true)`, `rateCallAnalysis Boolean @default(false)`. The regenerated Prisma client exposes these on the `LsaAutomationConfig` type.

- [ ] **Step 1: Add the columns to the model**

In `prisma/schema.prisma`, inside `model LsaAutomationConfig`, add after the existing `sensitivity` line:

```prisma
  // WhatsApp lead alerts (used now) — shape:
  // { enabled, onNewLead, onConsumerReply, onAutoReply, onSequenceComplete }
  notifyWhatsapp      Json?
  // Auto-Rate — persist-only until the Auto-Rate logic spec ships.
  rateInstructions    String?  @db.Text
  autoRateEnabled     Boolean  @default(false)
  rateMessageAnalysis Boolean  @default(true)
  rateCallAnalysis    Boolean  @default(false)
```

- [ ] **Step 2: Validate the schema**

Run: `npx prisma validate`
Expected: "The schema at prisma/schema.prisma is valid 🚀"

- [ ] **Step 3: Author the migration SQL**

Run:
```bash
mkdir -p prisma/migrations/20260910120000_lsa_whatsapp_alerts_autorate
npx prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script > prisma/migrations/20260910120000_lsa_whatsapp_alerts_autorate/migration.sql
```
Open the generated `migration.sql` and confirm it only contains `ALTER TABLE "LsaAutomationConfig" ADD COLUMN ...` statements (five additive columns, no drops).

- [ ] **Step 4: Apply the migration + regenerate the client**

Run:
```bash
npx prisma migrate deploy
npx prisma generate
```
Expected: migration applies cleanly; client regenerates.

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit`
Expected: PASS (no references to the new fields yet, so this just confirms the client regenerated).

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20260910120000_lsa_whatsapp_alerts_autorate/migration.sql
git commit -m "feat(lsa): config columns for whatsapp alerts + staged auto-rate

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Pure formatters (`format.ts`)

**Files:**
- Create: `src/lib/lsa/format.ts`
- Create: `src/lib/lsa/__tests__/format.test.ts`
- Modify: `src/components/lsa/lsa-ui.tsx` (re-export `humanizeService` from the new module to keep one source of truth)

**Interfaces:**
- Produces:
  - `humanizeService(serviceId: string | null | undefined): string | null`
  - `truncatePreview(text: string | null | undefined, max?: number): string`
  - `type LsaNotifyEvent = "newLead" | "consumerReply" | "autoReply" | "sequenceComplete"`
  - `formatNotification(event: LsaNotifyEvent, args: { service: string | null; at: Date; preview?: string | null; followupCount?: number }): string`

- [ ] **Step 1: Write the failing test**

Create `src/lib/lsa/__tests__/format.test.ts`:

```ts
import {
  humanizeService,
  truncatePreview,
  formatNotification,
} from "@/lib/lsa/format";

describe("humanizeService", () => {
  it("strips prefixes and title-cases", () => {
    expect(humanizeService("job_type_id_garage_door_repair")).toBe(
      "Garage door repair"
    );
  });
  it("returns null for empty", () => {
    expect(humanizeService(null)).toBeNull();
  });
});

describe("truncatePreview", () => {
  it("passes short text through", () => {
    expect(truncatePreview("hello")).toBe("hello");
  });
  it("truncates long text with an ellipsis", () => {
    const s = "a".repeat(200);
    const out = truncatePreview(s, 140);
    expect(out.length).toBe(141); // 140 + ellipsis char
    expect(out.endsWith("…")).toBe(true);
  });
  it("returns empty string for null", () => {
    expect(truncatePreview(null)).toBe("");
  });
});

describe("formatNotification", () => {
  const at = new Date("2026-09-10T15:30:00Z");
  it("new lead includes service, time and preview", () => {
    const s = formatNotification("newLead", {
      service: "Garage door repair",
      at,
      preview: "My door is stuck",
    });
    expect(s).toContain("New LSA lead");
    expect(s).toContain("Garage door repair");
    expect(s).toContain("My door is stuck");
  });
  it("falls back to a generic service label when null", () => {
    const s = formatNotification("newLead", { service: null, at, preview: "hi" });
    expect(s).toContain("LSA lead");
  });
  it("consumer reply quotes the preview", () => {
    const s = formatNotification("consumerReply", {
      service: "HVAC",
      at,
      preview: "Yes tomorrow works",
    });
    expect(s).toContain("replied");
    expect(s).toContain("Yes tomorrow works");
  });
  it("sequence complete reports the follow-up count", () => {
    const s = formatNotification("sequenceComplete", {
      service: "HVAC",
      at,
      followupCount: 3,
    });
    expect(s).toContain("went cold");
    expect(s).toContain("3");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/lsa/__tests__/format.test.ts`
Expected: FAIL — cannot find module `@/lib/lsa/format`.

- [ ] **Step 3: Write the implementation**

Create `src/lib/lsa/format.ts`:

```ts
export type LsaNotifyEvent =
  | "newLead"
  | "consumerReply"
  | "autoReply"
  | "sequenceComplete";

/** Google service id → human label, e.g. "job_type_id_garage_door_repair"
 *  → "Garage door repair". Mirrors the helper in lsa-ui.tsx (single source). */
export function humanizeService(
  serviceId: string | null | undefined
): string | null {
  if (!serviceId) return null;
  const raw = serviceId.includes(":") ? serviceId.split(":").pop()! : serviceId;
  const cleaned = raw
    .replace(/^(service_area_business_|job_type_id_)/, "")
    .replace(/_/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function truncatePreview(
  text: string | null | undefined,
  max = 140
): string {
  const t = (text ?? "").trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  return t.slice(0, max) + "…";
}

function serviceLabel(service: string | null): string {
  return service ?? "LSA lead";
}

export function formatNotification(
  event: LsaNotifyEvent,
  args: {
    service: string | null;
    at: Date;
    preview?: string | null;
    followupCount?: number;
  }
): string {
  const svc = serviceLabel(args.service);
  const preview = truncatePreview(args.preview);
  const time = args.at.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  switch (event) {
    case "newLead":
      return `🔔 New LSA lead — ${svc} · ${time}${preview ? `\n"${preview}"` : ""}`;
    case "consumerReply":
      return `💬 ${svc} lead replied:${preview ? `\n"${preview}"` : ""}`;
    case "autoReply":
      return `✅ Auto-replied to ${svc} lead:${preview ? `\n"${preview}"` : ""}`;
    case "sequenceComplete":
      return `⏳ ${svc} lead went cold — no reply after ${
        args.followupCount ?? 0
      } follow-ups.`;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/lsa/__tests__/format.test.ts`
Expected: PASS.

- [ ] **Step 5: De-duplicate `humanizeService` in the UI**

In `src/components/lsa/lsa-ui.tsx`, delete the local `export function humanizeService(...) { ... }` block (currently around lines 135–144) and add near the top imports:

```ts
import { humanizeService } from "@/lib/lsa/format";
```

Then re-export it (other modules import it from `lsa-ui`) by adding, after the imports:

```ts
export { humanizeService };
```

(`leadTitle` in the same file keeps calling `humanizeService` — it now resolves to the imported one.)

- [ ] **Step 6: Type-check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/lib/lsa/format.ts src/lib/lsa/__tests__/format.test.ts src/components/lsa/lsa-ui.tsx
git commit -m "feat(lsa): shared no-PII notification formatters

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 3: Resolve `lsaCustomerId → projectId` (`notify-resolve.ts`)

**Files:**
- Create: `src/lib/lsa/notify-resolve.ts`
- Create: `src/lib/lsa/__tests__/notify-resolve.test.ts`

**Interfaces:**
- Consumes: `magnetQuery` from `@/lib/magnet/db`, `prisma` from `@/lib/prisma`.
- Produces: `resolveProjectForLsaCustomer(lsaCustomerId: string): Promise<string | null>` — the MagnetOS `Project.id` whose linked magnet client owns this LSA id **and** has a `WhatsappGroup`; otherwise `null`.

- [ ] **Step 1: Write the failing test**

Create `src/lib/lsa/__tests__/notify-resolve.test.ts`:

```ts
import { resolveProjectForLsaCustomer } from "@/lib/lsa/notify-resolve";
import { magnetQuery } from "@/lib/magnet/db";
import prisma from "@/lib/prisma";

jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { project: { findFirst: jest.fn() } },
}));

const mockMagnet = magnetQuery as jest.Mock;
const mockFindFirst = prisma.project.findFirst as unknown as jest.Mock;

beforeEach(() => jest.clearAllMocks());

it("returns the project id when a magnet client + WA group exist", async () => {
  mockMagnet.mockResolvedValue([{ id: 42 }]);
  mockFindFirst.mockResolvedValue({ id: "proj_1", whatsappGroup: { id: "g1" } });
  await expect(resolveProjectForLsaCustomer("111")).resolves.toBe("proj_1");
  expect(mockFindFirst).toHaveBeenCalledWith(
    expect.objectContaining({ where: { magnetClientId: 42 } })
  );
});

it("returns null when no magnet client matches", async () => {
  mockMagnet.mockResolvedValue([]);
  await expect(resolveProjectForLsaCustomer("999")).resolves.toBeNull();
  expect(mockFindFirst).not.toHaveBeenCalled();
});

it("returns null when the project has no WhatsApp group", async () => {
  mockMagnet.mockResolvedValue([{ id: 42 }]);
  mockFindFirst.mockResolvedValue({ id: "proj_1", whatsappGroup: null });
  await expect(resolveProjectForLsaCustomer("111")).resolves.toBeNull();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/lsa/__tests__/notify-resolve.test.ts`
Expected: FAIL — cannot find module `@/lib/lsa/notify-resolve`.

- [ ] **Step 3: Write the implementation**

Create `src/lib/lsa/notify-resolve.ts`:

```ts
import prisma from "@/lib/prisma";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";

/**
 * Resolve an LSA customer id to the MagnetOS project id whose linked magnet
 * client owns that id AND has a WhatsApp group. Returns null (silent skip) when
 * anything in the chain is missing. Comma-aware: the magnet `clients`
 * `lsa_customer_id` column can hold "111,222".
 */
export async function resolveProjectForLsaCustomer(
  lsaCustomerId: string
): Promise<string | null> {
  if (!isMagnetConfigured()) return null;
  const id = lsaCustomerId.trim();
  if (!id) return null;

  const rows = await magnetQuery<{ id: number }>(
    "SELECT id FROM clients WHERE $1 = ANY(string_to_array(replace(lsa_customer_id, ' ', ''), ',')) AND client_status IS DISTINCT FROM false LIMIT 1",
    [id]
  );
  const magnetClientId = rows[0]?.id;
  if (magnetClientId == null) return null;

  const project = await prisma.project.findFirst({
    where: { magnetClientId },
    select: { id: true, whatsappGroup: { select: { id: true } } },
  });
  if (!project || !project.whatsappGroup) return null;
  return project.id;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/lsa/__tests__/notify-resolve.test.ts`
Expected: PASS.

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/lsa/notify-resolve.ts src/lib/lsa/__tests__/notify-resolve.test.ts
git commit -m "feat(lsa): resolve lsa customer id to a whatsapp-linked project

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 4: The choke point (`notify.ts`)

**Files:**
- Create: `src/lib/lsa/notify.ts`
- Create: `src/lib/lsa/__tests__/notify.test.ts`

**Interfaces:**
- Consumes: `resolveProjectForLsaCustomer` (Task 3); `formatNotification`, `humanizeService`, `LsaNotifyEvent` (Task 2); `sendSystemMessageToProject` from `@/lib/whatsapp/agent-send`; `LsaAutomationConfig`, `LsaLead` from `@prisma/client`.
- Produces:
  - `type NotifyWhatsappSettings = { enabled: boolean; onNewLead: boolean; onConsumerReply: boolean; onAutoReply: boolean; onSequenceComplete: boolean }`
  - `const DEFAULT_NOTIFY_WHATSAPP: NotifyWhatsappSettings`
  - `parseNotifyWhatsapp(raw: unknown): NotifyWhatsappSettings`
  - `shouldNotify(settings: NotifyWhatsappSettings, event: LsaNotifyEvent): boolean`
  - `notifyLeadEvent(params: { config: LsaAutomationConfig | null; lead: LsaLead; event: LsaNotifyEvent; preview?: string | null; followupCount?: number }): Promise<void>`

- [ ] **Step 1: Write the failing test**

Create `src/lib/lsa/__tests__/notify.test.ts`:

```ts
import {
  parseNotifyWhatsapp,
  shouldNotify,
  notifyLeadEvent,
  DEFAULT_NOTIFY_WHATSAPP,
} from "@/lib/lsa/notify";
import { resolveProjectForLsaCustomer } from "@/lib/lsa/notify-resolve";
import { sendSystemMessageToProject } from "@/lib/whatsapp/agent-send";

jest.mock("@/lib/lsa/notify-resolve", () => ({
  resolveProjectForLsaCustomer: jest.fn(),
}));
jest.mock("@/lib/whatsapp/agent-send", () => ({
  sendSystemMessageToProject: jest.fn(),
}));

const mockResolve = resolveProjectForLsaCustomer as jest.Mock;
const mockSend = sendSystemMessageToProject as jest.Mock;

beforeEach(() => jest.clearAllMocks());

const cfg = (over: Partial<Record<string, unknown>> = {}) =>
  ({
    lsaCustomerId: "111",
    notifyWhatsapp: {
      enabled: true,
      onNewLead: true,
      onConsumerReply: true,
      onAutoReply: true,
      onSequenceComplete: true,
    },
    ...over,
  }) as never;

const lead = { lsaCustomerId: "111", serviceId: "job_type_id_hvac" } as never;

describe("parseNotifyWhatsapp", () => {
  it("returns all-false defaults for null/garbage", () => {
    expect(parseNotifyWhatsapp(null)).toEqual(DEFAULT_NOTIFY_WHATSAPP);
    expect(parseNotifyWhatsapp("nope")).toEqual(DEFAULT_NOTIFY_WHATSAPP);
  });
  it("coerces partial objects", () => {
    expect(parseNotifyWhatsapp({ enabled: true, onNewLead: true })).toEqual({
      ...DEFAULT_NOTIFY_WHATSAPP,
      enabled: true,
      onNewLead: true,
    });
  });
});

describe("shouldNotify", () => {
  it("false when master off", () => {
    expect(
      shouldNotify({ ...DEFAULT_NOTIFY_WHATSAPP, onNewLead: true }, "newLead")
    ).toBe(false);
  });
  it("true when master + event on", () => {
    expect(
      shouldNotify(
        { ...DEFAULT_NOTIFY_WHATSAPP, enabled: true, onNewLead: true },
        "newLead"
      )
    ).toBe(true);
  });
});

describe("notifyLeadEvent", () => {
  it("does nothing when config is null", async () => {
    await notifyLeadEvent({ config: null, lead, event: "newLead" });
    expect(mockResolve).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });
  it("does nothing when the event toggle is off", async () => {
    await notifyLeadEvent({
      config: cfg({ notifyWhatsapp: { enabled: true, onNewLead: false } }),
      lead,
      event: "newLead",
    });
    expect(mockSend).not.toHaveBeenCalled();
  });
  it("does nothing when resolution returns null", async () => {
    mockResolve.mockResolvedValue(null);
    await notifyLeadEvent({ config: cfg(), lead, event: "newLead" });
    expect(mockSend).not.toHaveBeenCalled();
  });
  it("sends the formatted body when all gates pass", async () => {
    mockResolve.mockResolvedValue("proj_1");
    mockSend.mockResolvedValue({ ok: true, messageId: "m", groupName: "g" });
    await notifyLeadEvent({
      config: cfg(),
      lead,
      event: "newLead",
      preview: "door stuck",
    });
    expect(mockSend).toHaveBeenCalledTimes(1);
    const arg = mockSend.mock.calls[0][0];
    expect(arg.projectId).toBe("proj_1");
    expect(arg.body).toContain("New LSA lead");
    expect(arg.body).toContain("door stuck");
  });
  it("never throws when the send rejects", async () => {
    mockResolve.mockResolvedValue("proj_1");
    mockSend.mockRejectedValue(new Error("boom"));
    await expect(
      notifyLeadEvent({ config: cfg(), lead, event: "autoReply", preview: "hi" })
    ).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/lsa/__tests__/notify.test.ts`
Expected: FAIL — cannot find module `@/lib/lsa/notify`.

- [ ] **Step 3: Write the implementation**

Create `src/lib/lsa/notify.ts`:

```ts
import type { LsaAutomationConfig, LsaLead } from "@prisma/client";
import { sendSystemMessageToProject } from "@/lib/whatsapp/agent-send";
import { resolveProjectForLsaCustomer } from "./notify-resolve";
import { formatNotification, humanizeService, type LsaNotifyEvent } from "./format";

export type { LsaNotifyEvent } from "./format";

export type NotifyWhatsappSettings = {
  enabled: boolean;
  onNewLead: boolean;
  onConsumerReply: boolean;
  onAutoReply: boolean;
  onSequenceComplete: boolean;
};

export const DEFAULT_NOTIFY_WHATSAPP: NotifyWhatsappSettings = {
  enabled: false,
  onNewLead: false,
  onConsumerReply: false,
  onAutoReply: false,
  onSequenceComplete: false,
};

export function parseNotifyWhatsapp(raw: unknown): NotifyWhatsappSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_NOTIFY_WHATSAPP };
  const r = raw as Record<string, unknown>;
  const b = (k: keyof NotifyWhatsappSettings) =>
    typeof r[k] === "boolean" ? (r[k] as boolean) : false;
  return {
    enabled: b("enabled"),
    onNewLead: b("onNewLead"),
    onConsumerReply: b("onConsumerReply"),
    onAutoReply: b("onAutoReply"),
    onSequenceComplete: b("onSequenceComplete"),
  };
}

const EVENT_KEY: Record<LsaNotifyEvent, keyof NotifyWhatsappSettings> = {
  newLead: "onNewLead",
  consumerReply: "onConsumerReply",
  autoReply: "onAutoReply",
  sequenceComplete: "onSequenceComplete",
};

export function shouldNotify(
  settings: NotifyWhatsappSettings,
  event: LsaNotifyEvent
): boolean {
  return settings.enabled && settings[EVENT_KEY[event]];
}

/**
 * Best-effort WhatsApp alert for one LSA lead event. Callers invoke this from
 * inside their existing once-only guards, so no dedup is done here. Never
 * throws — a failed alert must not break ingestion or replies.
 */
export async function notifyLeadEvent(params: {
  config: LsaAutomationConfig | null;
  lead: LsaLead;
  event: LsaNotifyEvent;
  preview?: string | null;
  followupCount?: number;
}): Promise<void> {
  try {
    const { config, lead, event, preview, followupCount } = params;
    if (!config) return;
    const settings = parseNotifyWhatsapp(config.notifyWhatsapp);
    if (!shouldNotify(settings, event)) return;

    const projectId = await resolveProjectForLsaCustomer(lead.lsaCustomerId);
    if (!projectId) return;

    const body = formatNotification(event, {
      service: humanizeService(lead.serviceId),
      at: new Date(),
      preview,
      followupCount,
    });
    const res = await sendSystemMessageToProject({ projectId, body });
    if (!res.ok && res.code !== "WRONG_PROVIDER") {
      console.error(`[lsa-notify] send failed (${res.code}): ${res.error}`);
    }
  } catch (err) {
    console.error(
      "[lsa-notify] unexpected error:",
      err instanceof Error ? err.message : err
    );
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/lsa/__tests__/notify.test.ts`
Expected: PASS.

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/lsa/notify.ts src/lib/lsa/__tests__/notify.test.ts
git commit -m "feat(lsa): notifyLeadEvent choke point for whatsapp lead alerts

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 5: Extend the config action (persist the new fields)

**Files:**
- Modify: `src/actions/lsa-automation.ts` (`configSchema`, `upsertLsaConfig`)
- Create: `src/lib/lsa/__tests__/config-notify-schema.test.ts`

**Interfaces:**
- Consumes: `parseNotifyWhatsapp` / `NotifyWhatsappSettings` (Task 4).
- Produces: `LsaConfigInput` gains optional `notifyWhatsapp`, `rateInstructions`, `autoRateEnabled`, `rateMessageAnalysis`, `rateCallAnalysis`; `upsertLsaConfig` persists them.

- [ ] **Step 1: Write the failing test**

Create `src/lib/lsa/__tests__/config-notify-schema.test.ts`:

```ts
import { notifyWhatsappSchema } from "@/actions/lsa-automation";

describe("notifyWhatsappSchema", () => {
  it("accepts a full settings object", () => {
    const r = notifyWhatsappSchema.safeParse({
      enabled: true,
      onNewLead: true,
      onConsumerReply: false,
      onAutoReply: false,
      onSequenceComplete: true,
    });
    expect(r.success).toBe(true);
  });
  it("rejects non-boolean fields", () => {
    const r = notifyWhatsappSchema.safeParse({ enabled: "yes" });
    expect(r.success).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/lsa/__tests__/config-notify-schema.test.ts`
Expected: FAIL — `notifyWhatsappSchema` is not exported.

- [ ] **Step 3: Extend the schema + action**

In `src/actions/lsa-automation.ts`, add above `configSchema`:

```ts
export const notifyWhatsappSchema = z.object({
  enabled: z.boolean(),
  onNewLead: z.boolean(),
  onConsumerReply: z.boolean(),
  onAutoReply: z.boolean(),
  onSequenceComplete: z.boolean(),
});
```

Inside `configSchema`, add these fields (after `alertsEnabled`):

```ts
  notifyWhatsapp: notifyWhatsappSchema.optional(),
  rateInstructions: z.string().trim().optional().nullable(),
  autoRateEnabled: z.boolean().optional(),
  rateMessageAnalysis: z.boolean().optional(),
  rateCallAnalysis: z.boolean().optional(),
```

In `upsertLsaConfig`, add the same five keys to **both** the `create` and `update` objects:

```ts
      notifyWhatsapp: d.notifyWhatsapp ?? Prisma.DbNull,
      rateInstructions: d.rateInstructions ?? null,
      autoRateEnabled: d.autoRateEnabled ?? false,
      rateMessageAnalysis: d.rateMessageAnalysis ?? true,
      rateCallAnalysis: d.rateCallAnalysis ?? false,
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/lsa/__tests__/config-notify-schema.test.ts`
Expected: PASS.

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit`
Expected: PASS (the new `d.*` fields exist on the parsed type and on the Prisma client from Task 1).

- [ ] **Step 6: Commit**

```bash
git add src/actions/lsa-automation.ts src/lib/lsa/__tests__/config-notify-schema.test.ts
git commit -m "feat(lsa): persist whatsapp-alert + staged auto-rate config fields

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 6: Wire the four call sites

**Files:**
- Modify: `src/lib/lsa/sync.ts` (`syncClientLeads` — newLead + consumerReply)
- Modify: `src/lib/lsa/scheduler.ts` (`tickLsaReply` — autoReply; `tickLsaFollowups` — autoReply + sequenceComplete)

**Interfaces:**
- Consumes: `notifyLeadEvent` (Task 4). In every call site the client's `LsaAutomationConfig` is already loaded in scope (`cfg`), and the lead row is `row` (sync) / `s.lead` / `lead` (scheduler).

**Verification note:** these ticks orchestrate the Google Ads API + Prisma + magnet DB; the notification *logic* is already fully unit-tested in Task 4, and each event sits inside an existing once-only guard. So this task is verified by `npx tsc --noEmit` + the full suite staying green (`npm test`), not a new brittle end-to-end mock. Do not add dedup — the guards provide it.

- [ ] **Step 1: Import the helper in `sync.ts`**

At the top of `src/lib/lsa/sync.ts`, add:

```ts
import { notifyLeadEvent } from "./notify";
```

- [ ] **Step 2: Emit `consumerReply` in `sync.ts`**

In `syncClientLeads`, the block that handles `transitionedToResponded` currently sends Discord only when `alertsOn`. Immediately **after** that `if (transitionedToResponded && alertsOn) { … }` block (still inside the `else if (shouldFetch)` branch), add:

```ts
      if (transitionedToResponded) {
        await notifyLeadEvent({
          config: cfg,
          lead: row,
          event: "consumerReply",
          preview: latestConsumerText,
        });
      }
```

- [ ] **Step 3: Emit `newLead` in `sync.ts`**

Immediately **after** the `if (created && row && alertsOn) { … }` Discord block, add:

```ts
    if (created && row) {
      await notifyLeadEvent({
        config: cfg,
        lead: row,
        event: "newLead",
        preview: latestConsumerText,
      });
    }
```

- [ ] **Step 4: Import the helper in `scheduler.ts`**

At the top of `src/lib/lsa/scheduler.ts`, add:

```ts
import { notifyLeadEvent } from "./notify";
```

- [ ] **Step 5: Emit `autoReply` in `tickLsaReply`**

In `tickLsaReply`, right after the `await prisma.lsaMessage.create({ … source: LsaMessageSource.AUTO_REPLY … })` call (before the follow-up-state update), add:

```ts
        await notifyLeadEvent({
          config: cfg,
          lead: s.lead,
          event: "autoReply",
          preview: reply,
        });
```

- [ ] **Step 6: Emit `autoReply` + `sequenceComplete` in `tickLsaFollowups`**

In `tickLsaFollowups`, inside the `if (step.templateToSend) { … }` block, right after the `await prisma.lsaMessage.create({ … source: LsaMessageSource.FOLLOWUP … })` call, add:

```ts
        await notifyLeadEvent({
          config: cfg,
          lead,
          event: "autoReply",
          preview: reply,
        });
```

Then, still inside the `for` loop after that block (after `ran += 1;` is fine, but before the `catch`), add the cold-lead alert. Place it immediately after the `if (step.templateToSend)` block closes:

```ts
      if (step.sequenceComplete) {
        await notifyLeadEvent({
          config: cfg,
          lead,
          event: "sequenceComplete",
          followupCount: steps.length,
        });
      }
```

(This runs only after the `claimed.count === 1` guard above, so it fires once when the sequence flips complete. `steps` is already in scope from `parseFollowups(cfg.followups)`.)

- [ ] **Step 7: Type-check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 8: Run the full LSA suite**

Run: `npx jest src/lib/lsa`
Expected: PASS (existing scheduler/sync/reply-drafter/config tests stay green; new format/notify/resolve tests pass).

- [ ] **Step 9: Commit**

```bash
git add src/lib/lsa/sync.ts src/lib/lsa/scheduler.ts
git commit -m "feat(lsa): emit whatsapp lead alerts at the four sync/reply events

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 7: Tabbed config dialog (Message Lead · Auto-Rate · Notifications)

**Files:**
- Modify: `src/components/tools/lsa/LsaAutomationView.tsx` (`ConfigDialog`)

**Interfaces:**
- Consumes: `LsaConfigInput` (extended in Task 5); `getLsaConfig` (returns the full row incl. new fields); shadcn `Tabs, TabsList, TabsTrigger, TabsContent` from `@/components/ui/tabs`.

**Verification note:** UI task — verified by `npx tsc --noEmit`, `npm run lint`, and manual browser check in **both light and dark modes** (per CLAUDE.md). No jest.

- [ ] **Step 1: Add imports + state**

In `src/components/tools/lsa/LsaAutomationView.tsx`, add to the imports:

```ts
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
```

Inside `ConfigDialog`, add state next to the existing `useState` hooks:

```ts
  // Notifications — WhatsApp lead alerts
  const [waEnabled, setWaEnabled] = useState(false);
  const [waNewLead, setWaNewLead] = useState(false);
  const [waConsumerReply, setWaConsumerReply] = useState(false);
  const [waAutoReply, setWaAutoReply] = useState(false);
  const [waSequenceComplete, setWaSequenceComplete] = useState(false);
  // Auto-Rate (persist-only)
  const [rateInstructions, setRateInstructions] = useState("");
  const [sensitivity, setSensitivity] = useState(50);
  const [rateMessageAnalysis, setRateMessageAnalysis] = useState(true);
```

- [ ] **Step 2: Load the new fields**

In the `useEffect` load block, inside `if (cfg) { … }`, add:

```ts
        const nw = (cfg.notifyWhatsapp ?? {}) as Record<string, boolean>;
        setWaEnabled(!!nw.enabled);
        setWaNewLead(!!nw.onNewLead);
        setWaConsumerReply(!!nw.onConsumerReply);
        setWaAutoReply(!!nw.onAutoReply);
        setWaSequenceComplete(!!nw.onSequenceComplete);
        setRateInstructions(cfg.rateInstructions ?? "");
        setSensitivity(typeof cfg.sensitivity === "number" ? cfg.sensitivity : 50);
        setRateMessageAnalysis(cfg.rateMessageAnalysis ?? true);
```

- [ ] **Step 3: Include the new fields in `save()`**

In the `save()` function, extend the `input` object:

```ts
      notifyWhatsapp: {
        enabled: waEnabled,
        onNewLead: waNewLead,
        onConsumerReply: waConsumerReply,
        onAutoReply: waAutoReply,
        onSequenceComplete: waSequenceComplete,
      },
      rateInstructions,
      rateMessageAnalysis,
      // autoRateEnabled intentionally omitted — stays false (feature not live)
```

- [ ] **Step 4: Wrap the body in tabs**

Replace the outer `<div className="space-y-6 pt-4"> … </div>` (the block containing Templates / Follow-ups / Schedule / AI voice / Alerts, lines ~441–634) with a `Tabs` wrapper. Keep the existing sections **as-is** but split them across tabs:

```tsx
        <Tabs defaultValue="message" className="pt-4">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="message">Message Lead</TabsTrigger>
            <TabsTrigger value="autorate">Auto-Rate</TabsTrigger>
            <TabsTrigger value="notifications">Notifications</TabsTrigger>
          </TabsList>

          {/* MESSAGE LEAD — existing sections, unchanged */}
          <TabsContent value="message" className="space-y-6 pt-4">
            {/* … Reply templates <section> … */}
            {/* … Follow-up sequence <section> … */}
            {/* … Business hours & timezone <section> … */}
            {/* … AI voice <section> … */}
          </TabsContent>

          {/* AUTO-RATE — persist-only, visibly not live */}
          <TabsContent value="autorate" className="space-y-5 pt-4">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-[12px] text-amber-700 dark:text-amber-300">
              Auto-rating isn&apos;t live yet — these settings are saved and will
              apply when it ships.
            </div>

            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3 opacity-70">
              <div>
                <p className="text-[13px] font-medium">Enable Auto-Rate</p>
                <p className="text-[11px] text-muted-foreground">
                  Automatically rate bad leads to win back Google credit.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-muted/85 dark:bg-card/40 px-2 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-inset ring-border/60">
                  Coming soon
                </span>
                <Switch checked={false} disabled />
              </div>
            </div>

            <FieldTextarea
              label="Business info for the rating AI"
              hint="e.g. 'We only serve residential customers.' 'Archive leads outside our service area.' 'We don't offer drain cleaning.'"
              value={rateInstructions}
              onChange={setRateInstructions}
              rows={4}
            />

            <div>
              <Label className="text-[11.5px]">Rating intensity</Label>
              <input
                type="range"
                min={0}
                max={100}
                value={sensitivity}
                onChange={(e) => setSensitivity(Number(e.target.value))}
                className="mt-2 w-full accent-emerald-600"
              />
              <div className="mt-1 flex justify-between text-[10.5px] text-muted-foreground">
                <span>Always positive</span>
                <span>Balanced</span>
                <span>Always negative</span>
              </div>
            </div>

            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Message lead analysis</p>
                <p className="text-[11px] text-muted-foreground">
                  Let the AI judge message-lead conversations.
                </p>
              </div>
              <Switch
                checked={rateMessageAnalysis}
                onCheckedChange={setRateMessageAnalysis}
              />
            </div>

            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3 opacity-70">
              <div>
                <p className="text-[13px] font-medium">Call lead analysis</p>
                <p className="text-[11px] text-muted-foreground">
                  Requires call recordings — not available via the official API.
                </p>
              </div>
              <Switch checked={false} disabled />
            </div>
          </TabsContent>

          {/* NOTIFICATIONS — WhatsApp wired; Discord team alerts; email/SMS soon */}
          <TabsContent value="notifications" className="space-y-5 pt-4">
            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Bell className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <p className="text-[13px] font-medium">Team alerts (Discord)</p>
                  <p className="text-[11px] text-muted-foreground">
                    Notify the team on new + replied leads.
                  </p>
                </div>
              </div>
              <Switch checked={alertsEnabled} onCheckedChange={setAlertsEnabled} />
            </div>

            <section className="space-y-3">
              <SectionEyebrow icon={MessageSquareText}>
                WhatsApp lead alerts
              </SectionEyebrow>
              {!account.projectId && (
                <p className="text-[11.5px] text-muted-foreground rounded-lg border border-dashed border-border/60 px-3 py-2">
                  Link a WhatsApp group to this client&apos;s project to enable
                  alerts. Toggles save now and start firing once a group is linked.
                </p>
              )}
              <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
                <p className="text-[13px] font-medium">Send WhatsApp alerts</p>
                <Switch checked={waEnabled} onCheckedChange={setWaEnabled} />
              </div>
              <div className="grid gap-2 sm:grid-cols-2" data-disabled={!waEnabled}>
                <ToggleRow label="New lead" checked={waNewLead} onChange={setWaNewLead} disabled={!waEnabled} />
                <ToggleRow label="Consumer replies" checked={waConsumerReply} onChange={setWaConsumerReply} disabled={!waEnabled} />
                <ToggleRow label="Auto-reply sent" checked={waAutoReply} onChange={setWaAutoReply} disabled={!waEnabled} />
                <ToggleRow label="Lead went cold" checked={waSequenceComplete} onChange={setWaSequenceComplete} disabled={!waEnabled} />
              </div>
            </section>

            <div className="rounded-xl border border-dashed border-border/60 px-4 py-3 text-[12px] text-muted-foreground">
              Email / SMS alerts — <span className="font-medium">coming soon</span>.
            </div>
          </TabsContent>
        </Tabs>
```

- [ ] **Step 5: Add the small `ToggleRow` helper**

At the bottom of the file (near the other local helpers like `SectionEyebrow`/`FieldTextarea`), add:

```tsx
function ToggleRow({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div
      className={`analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-2.5 ${
        disabled ? "opacity-50" : ""
      }`}
    >
      <span className="text-[12.5px]">{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  );
}
```

- [ ] **Step 6: Type-check + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: PASS. (Confirm `Bell`, `MessageSquareText`, `SectionEyebrow`, `FieldTextarea`, `Switch`, `Label` are already imported in this file — they are used by the existing dialog; add any that the linter flags as missing.)

- [ ] **Step 7: Manual browser verification (both themes)**

`npm run dev` → `/tools/lsa` → open a client's config. Confirm: three tabs render; Message Lead shows the original controls; Auto-Rate shows the "not live" banner with the Enable toggle disabled + "Coming soon"; Notifications shows the WhatsApp master + four sub-toggles (sub-toggles disabled until master on) and the Discord + "Email/SMS coming soon" rows. Save, reopen, confirm values round-trip. Verify in **light and dark**.

- [ ] **Step 8: Commit**

```bash
git add src/components/tools/lsa/LsaAutomationView.tsx
git commit -m "feat(lsa): tabbed config — message lead, staged auto-rate, whatsapp alerts

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage:**
- Tabbed surface (Message Lead / Auto-Rate / Notifications) → Task 7. ✅
- WhatsApp alerts, 4 configurable events, no-PII content → Tasks 2, 4, 6, 7. ✅
- Resolution `lsaCustomerId → project/group`, silent skip → Task 3. ✅
- Config persistence (`notifyWhatsapp` + staged Auto-Rate fields, reuse `sensitivity`) → Tasks 1, 5. ✅
- Idempotency via existing once-only guards, no new columns → Task 6 (design note). ✅
- Auto-Rate dead-switch mitigation (disabled enable + banner) → Task 7. ✅
- whapi-gated / dev no-op → inherited from `sendSystemMessageToProject`, Global Constraints. ✅
- Non-goals (auto-rate logic, report, email/SMS, call leads, deep links) → excluded. ✅

**Placeholder scan:** No TBD/TODO; every code + test step has concrete content. UI task uses `{/* … */}` only to mark verbatim-moved existing sections, with explicit line references — not new code to invent.

**Type consistency:** `LsaNotifyEvent` defined in Task 2, re-exported + consumed in Task 4/6. `NotifyWhatsappSettings` keys (`enabled/onNewLead/onConsumerReply/onAutoReply/onSequenceComplete`) match across Tasks 4, 5, 7 and the Prisma JSON. `resolveProjectForLsaCustomer` signature matches between Tasks 3 and 4. `notifyLeadEvent` param shape (`{ config, lead, event, preview?, followupCount? }`) matches between Task 4 and all call sites in Task 6.
