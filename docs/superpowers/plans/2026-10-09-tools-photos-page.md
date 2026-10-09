# Tools → Photos Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every team role a Tools → Photos page to manage, run and review the Photo Optimization automation per client, and move the photo results table there from Tools → GBP.

**Architecture:** A pure checklist helper predicts whether a client's run will be blocked. New server actions in `src/actions/photos.ts` feed an overview (every active client) and a per-client detail. The existing GBP Photos table moves into a reusable component. The page is a server component that hands initial data to one client view, switching between overview and detail with `?client=`.

**Tech Stack:** Next.js 16 App Router, React 19, Prisma 7, Jest, shadcn/ui, Tailwind 4, sonner, date-fns, lucide-react.

**Spec:** `docs/superpowers/specs/2026-10-08-tools-photos-page-design.md`

## Global Constraints

- Audience: ADMIN / MANAGER / MEMBER via `requireAdminOrManager()` from `@/lib/agents/auth` (it already allows MEMBER). CLIENT blocked. No new permission checks.
- Run now = the existing `runAutomationClientNow` (respects the client's auto-publish). No test run that never publishes.
- Client lists show `ClientAccount.status = "ACTIVE"` clients that are magnet-active (`client_status IS DISTINCT FROM false`), but always keep clients that are enrolled or already have photos.
- No `rgba(255,255,255,…)`. Use semantic tokens. Verify light + dark (the user runs `npm run dev`; don't start a preview server).
- No em/en dashes in UI copy.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Stage specific files only. Branch: `staging`.

## File map

| File | Responsibility |
|---|---|
| Create `src/lib/photos/checklist.ts` | Pure `photoSetupChecklist()`: setup items + `ready` |
| Create `src/lib/photos/__tests__/checklist.test.ts` | Tests for it |
| Modify `src/actions/photos.ts` | `listPhotoClients`, `getPhotoClientChecklist`, `listPhotoRuns`, `runPhotoClientNow`; revalidate `/tools/photos` |
| Modify `src/actions/__tests__/photos.test.ts` | Tests for `listPhotoClients` |
| Create `src/components/tools/photos/PhotoResultsTable.tsx` | The moved photos table (no status strip) |
| Create `src/components/tools/photos/ChecklistChips.tsx` | Chip row for a checklist |
| Create `src/components/tools/photos/PhotoClientDetail.tsx` | Status bar, Run now, Settings, table, run history |
| Create `src/components/tools/photos/PhotosToolView.tsx` | Overview table + switch to detail |
| Create `src/app/(dashboard)/tools/photos/page.tsx` | Server page |
| Modify `src/components/shared/sidebar.tsx` | "Photos" link for the whole team |
| Modify `src/components/tools/gbp/GbpManagerView.tsx` | Photos tab → link card |
| Delete `src/components/tools/gbp/GbpPhotosTab.tsx` | Replaced |
| Modify `CLAUDE.md` | UI line in Photo Optimization |

---

### Task 1: Setup checklist helper

**Files:**
- Create: `src/lib/photos/checklist.ts`
- Test: `src/lib/photos/__tests__/checklist.test.ts`

**Interfaces:**
- Consumes: `parseServices`, `parseGeoPoints` from `@/lib/photos/config`; `parseServiceArea`, `stateFromAddress` from `@/lib/photos/service-area`.
- Produces:
  ```ts
  export type ChecklistState = "ok" | "fallback" | "missing" | "unknown";
  export type ChecklistItem = { key: "aiContext" | "services" | "locations" | "drive" | "gbp" | "wordpress"; label: string; state: ChecklistState; required: boolean; hint: string };
  export type PhotoChecklist = { items: ChecklistItem[]; ready: boolean };
  export type PhotoChecklistInput = { aiContext: string | null; services: string | null; serviceArea: string | null; address: string | null; geoPoints: unknown; photosFolderId: string | null; projectDriveFolderId: string | null; clientDrive: string | null; gbpLinked: boolean | null; wpConfigured: boolean };
  export function photoSetupChecklist(i: PhotoChecklistInput): PhotoChecklist;
  ```

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/photos/__tests__/checklist.test.ts
import { photoSetupChecklist, type PhotoChecklistInput } from "@/lib/photos/checklist";

const full: PhotoChecklistInput = {
  aiContext: "Garage door company in Plano",
  services: "Garage Door Repair",
  serviceArea: null,
  address: null,
  geoPoints: [{ city: "Plano", state: "TX", lat: 33, lng: -96.7 }],
  photosFolderId: "f1",
  projectDriveFolderId: null,
  clientDrive: null,
  gbpLinked: true,
  wpConfigured: true,
};
const state = (i: PhotoChecklistInput, key: string) => photoSetupChecklist(i).items.find((x) => x.key === key)?.state;

it("is ready when every required item is set", () => {
  const c = photoSetupChecklist(full);
  expect(c.ready).toBe(true);
  expect(c.items.map((i) => i.key)).toEqual(["aiContext", "services", "locations", "drive", "gbp", "wordpress"]);
});

it("flags each missing required item", () => {
  expect(state({ ...full, aiContext: "  " }, "aiContext")).toBe("missing");
  expect(state({ ...full, services: "" }, "services")).toBe("missing");
  expect(state({ ...full, photosFolderId: null }, "drive")).toBe("missing");
  expect(state({ ...full, gbpLinked: false }, "gbp")).toBe("missing");
  expect(photoSetupChecklist({ ...full, gbpLinked: false }).ready).toBe(false);
});

it("accepts any Drive source", () => {
  expect(state({ ...full, photosFolderId: null, projectDriveFolderId: "p" }, "drive")).toBe("ok");
  expect(state({ ...full, photosFolderId: null, clientDrive: "https://drive.google.com/drive/folders/x" }, "drive")).toBe("ok");
});

it("uses the service area when no locations are saved", () => {
  const i = { ...full, geoPoints: [], serviceArea: "Plano, TX; Frisco, TX" };
  expect(state(i, "locations")).toBe("fallback");
  expect(photoSetupChecklist(i).ready).toBe(true);
  expect(state({ ...full, geoPoints: [], serviceArea: "Springfield metro" }, "locations")).toBe("missing");
  expect(state({ ...full, geoPoints: [], serviceArea: "Plano", address: "1 Main St, Plano, TX 75024" }, "locations")).toBe("fallback");
});

it("treats an unknown GBP link and missing WordPress as non-blocking", () => {
  expect(state({ ...full, gbpLinked: null }, "gbp")).toBe("unknown");
  expect(photoSetupChecklist({ ...full, gbpLinked: null }).ready).toBe(true);
  expect(state({ ...full, wpConfigured: false }, "wordpress")).toBe("missing");
  expect(photoSetupChecklist({ ...full, wpConfigured: false }).ready).toBe(true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/photos/__tests__/checklist.test.ts`
Expected: FAIL, `Cannot find module '@/lib/photos/checklist'`

- [ ] **Step 3: Write the implementation**

```ts
// src/lib/photos/checklist.ts
import { parseGeoPoints, parseServices } from "@/lib/photos/config";
import { parseServiceArea, stateFromAddress } from "@/lib/photos/service-area";

export type ChecklistState = "ok" | "fallback" | "missing" | "unknown";
export type ChecklistItem = {
  key: "aiContext" | "services" | "locations" | "drive" | "gbp" | "wordpress";
  label: string;
  state: ChecklistState;
  required: boolean;
  hint: string;
};
export type PhotoChecklist = { items: ChecklistItem[]; ready: boolean };
export type PhotoChecklistInput = {
  aiContext: string | null;
  services: string | null;
  serviceArea: string | null;
  address: string | null;
  geoPoints: unknown;
  photosFolderId: string | null;
  projectDriveFolderId: string | null;
  clientDrive: string | null;
  /** null = GBP API not configured, can't tell. */
  gbpLinked: boolean | null;
  wpConfigured: boolean;
};

/**
 * What a Photo Optimization run needs, in the same order buildRunContext
 * checks it, so the chips predict whether a run will be blocked.
 */
export function photoSetupChecklist(i: PhotoChecklistInput): PhotoChecklist {
  const hasLocations = parseGeoPoints(i.geoPoints).length > 0;
  const areaCities = hasLocations ? 0 : parseServiceArea(i.serviceArea, stateFromAddress(i.address)).length;
  const items: ChecklistItem[] = [
    {
      key: "aiContext", label: "AI Context", required: true,
      state: i.aiContext?.trim() ? "ok" : "missing",
      hint: "Clients page → Brain. Runs skip clients without it.",
    },
    {
      key: "services", label: "Services", required: true,
      state: parseServices(i.services).length > 0 ? "ok" : "missing",
      hint: "Clients page → services. Used to name and describe photos.",
    },
    {
      key: "locations", label: "Locations", required: true,
      state: hasLocations ? "ok" : areaCities > 0 ? "fallback" : "missing",
      hint: hasLocations
        ? "Cities saved in Photo settings."
        : areaCities > 0
          ? `Will be filled from the service area on the next run (${areaCities} cit${areaCities === 1 ? "y" : "ies"}).`
          : "Add the service area on the Clients page, or cities in Photo settings.",
    },
    {
      key: "drive", label: "Drive folder", required: true,
      state: i.photosFolderId || i.projectDriveFolderId || i.clientDrive ? "ok" : "missing",
      hint: "Photo settings → photos folder, or the project's Drive folder.",
    },
    {
      key: "gbp", label: "GBP linked", required: true,
      state: i.gbpLinked === null ? "unknown" : i.gbpLinked ? "ok" : "missing",
      hint: i.gbpLinked === null ? "GBP isn't configured in MagnetOS, can't check." : "Link the client's GBP location in Tools → GBP.",
    },
    {
      key: "wordpress", label: "WordPress", required: false,
      state: i.wpConfigured ? "ok" : "missing",
      hint: i.wpConfigured ? "Photos also go to the website gallery." : "Optional. Without it photos go to GBP only.",
    },
  ];
  return { items, ready: items.every((x) => !x.required || x.state !== "missing") };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/photos/__tests__/checklist.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add src/lib/photos/checklist.ts src/lib/photos/__tests__/checklist.test.ts
git commit -m "feat(photos): setup checklist helper

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Server actions for the page

**Files:**
- Modify: `src/actions/photos.ts`
- Test: `src/actions/__tests__/photos.test.ts`

**Interfaces:**
- Consumes: `photoSetupChecklist`, `PhotoChecklist` (Task 1); `getWpCreds` (`@/lib/photos/config`); `isMagnetConfigured`, `magnetQuery` (`@/lib/magnet/db`); `isGbpConfigured` (`@/lib/gbp/oauth`); `resolveGbpLinkage`, `getClientGbpLocationNames` (`@/lib/gbp/linkage`); `runAutomationClientNow` (`@/actions/automations`).
- Produces:
  ```ts
  export type PhotoRunSummary = { at: Date; ok: boolean; headline: string };
  export type PhotoClientRow = { id: string; businessName: string; enrolled: boolean; checklist: PhotoChecklist; lastRun: PhotoRunSummary | null; pending: number };
  export async function listPhotoClients(): Promise<{ automationId: string | null; rows: PhotoClientRow[] }>;
  export async function getPhotoClientChecklist(clientAccountId: string): Promise<PhotoChecklist>;
  export async function listPhotoRuns(clientAccountId: string): Promise<{ id: string; at: Date; status: string; ok: boolean; text: string; durationMs: number | null }[]>;
  export async function runPhotoClientNow(clientAccountId: string): Promise<{ ok: boolean; message: string }>;
  ```

- [ ] **Step 1: Write the failing test** (append to the existing file; extend its mocks)

In `src/actions/__tests__/photos.test.ts`, change the prisma mock to:

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    photoCandidate: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn(), delete: jest.fn(), findMany: jest.fn(), groupBy: jest.fn() },
    automation: { findUnique: jest.fn() },
    automationClient: { upsert: jest.fn(), findUnique: jest.fn(), findMany: jest.fn() },
    photoAutomationConfig: { update: jest.fn() },
    skillRun: { findFirst: jest.fn(), findMany: jest.fn() },
    clientAccount: { findUnique: jest.fn(), findMany: jest.fn() },
  },
}));
```

and add, below the other `jest.mock` calls:

```ts
jest.mock("@/lib/magnet/db", () => ({ isMagnetConfigured: jest.fn(() => true), magnetQuery: jest.fn() }));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: jest.fn(() => true) }));
jest.mock("@/lib/gbp/linkage", () => ({ resolveGbpLinkage: jest.fn(), getClientGbpLocationNames: jest.fn() }));
jest.mock("@/actions/automations", () => ({ runAutomationClientNow: jest.fn() }));
```

Add `listPhotoClients` and `runPhotoClientNow` to the `@/actions/photos` import, then append:

```ts
import { magnetQuery } from "@/lib/magnet/db";
import { resolveGbpLinkage } from "@/lib/gbp/linkage";
import { runAutomationClientNow } from "@/actions/automations";

const client = (id: string, magnetClientId: number | null, extra: Record<string, unknown> = {}) => ({
  id, businessName: id.toUpperCase(), magnetClientId,
  aiContext: "ctx", services: "Roofing", serviceArea: null, address: null, clientDrive: null,
  project: { googleDriveFolderId: "root" },
  photoAutomationConfig: { geoPoints: [{ city: "Plano", state: "TX", lat: 1, lng: 2 }], photosFolderId: null, wpSiteUrl: null, wpUsername: null, wpAppPasswordEnc: null },
  ...extra,
});

describe("listPhotoClients", () => {
  beforeEach(() => {
    db.automation.findUnique.mockResolvedValue({ id: "auto1" });
    db.clientAccount.findMany.mockResolvedValue([client("a", 1), client("b", 2), client("c", 3), client("d", null)]);
    (magnetQuery as jest.Mock).mockResolvedValue([{ id: 1 }]); // only magnet client 1 is active
    db.automationClient.findMany.mockResolvedValue([{ clientAccountId: "b", enabled: true }]);
    db.photoCandidate.groupBy.mockResolvedValue([{ clientAccountId: "c", status: "PENDING_APPROVAL", _count: { _all: 2 } }]);
    db.skillRun.findMany.mockResolvedValue([
      { clientAccountId: "a", queuedAt: new Date("2026-10-01"), status: "COMPLETED", output: { result: "Picked 3\nmore" }, error: null },
    ]);
    (resolveGbpLinkage as jest.Mock).mockResolvedValue({ locationsByClient: new Map([["a", ["loc/1"]]]) });
  });

  it("keeps magnet-active clients plus enrolled ones and ones with photos", async () => {
    const res = await listPhotoClients();
    expect(res.automationId).toBe("auto1");
    expect(res.rows.map((r) => r.id)).toEqual(["a", "b", "c"]); // d: no magnet link, not enrolled, no photos
  });

  it("fills enrollment, pending count, last run and the GBP item", async () => {
    const { rows } = await listPhotoClients();
    const [a, b, c] = rows;
    expect(a.lastRun).toEqual({ at: new Date("2026-10-01"), ok: true, headline: "Picked 3" });
    expect(a.checklist.items.find((i) => i.key === "gbp")?.state).toBe("ok");
    expect(b.enrolled).toBe(true);
    expect(b.checklist.items.find((i) => i.key === "gbp")?.state).toBe("missing");
    expect(c.pending).toBe(2);
  });

  it("works before the automation is seeded", async () => {
    db.automation.findUnique.mockResolvedValue(null);
    const res = await listPhotoClients();
    expect(res.automationId).toBeNull();
    expect(res.rows.every((r) => !r.enrolled && r.lastRun === null)).toBe(true);
  });
});

describe("runPhotoClientNow", () => {
  it("delegates to the automation's Run now", async () => {
    db.automation.findUnique.mockResolvedValue({ id: "auto1" });
    (runAutomationClientNow as jest.Mock).mockResolvedValue({ ok: true, message: "done" });
    expect(await runPhotoClientNow("a")).toEqual({ ok: true, message: "done" });
    expect(runAutomationClientNow).toHaveBeenCalledWith("auto1", "a");
  });

  it("refuses when the automation isn't seeded", async () => {
    db.automation.findUnique.mockResolvedValue(null);
    expect((await runPhotoClientNow("a")).ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/actions/__tests__/photos.test.ts`
Expected: FAIL, `listPhotoClients is not a function` (and the same for `runPhotoClientNow`)

- [ ] **Step 3: Implement in `src/actions/photos.ts`**

Add imports at the top (keep the existing ones):

```ts
import { isMagnetConfigured, magnetQuery } from "@/lib/magnet/db";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { resolveGbpLinkage, getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { photoSetupChecklist, type PhotoChecklist } from "@/lib/photos/checklist";
import { runAutomationClientNow } from "@/actions/automations";
```

Replace `const GBP_PATH = "/tools/gbp";` with:

```ts
const GBP_PATH = "/tools/gbp";
const PHOTOS_PATH = "/tools/photos";
/** Every page that shows photo data. */
function revalidatePhotos() {
  revalidatePath(PHOTOS_PATH);
  revalidatePath(GBP_PATH);
}
```

Then replace **every** `revalidatePath(GBP_PATH);` in the file with `revalidatePhotos();` (in `setPhotoEnrollment`, `approvePhotos`, `rejectPhoto`, `retryPhoto` (twice), `restorePhoto`, `updatePhoto`, `updatePhotoSettings`). Leave the `revalidatePath("/automations")` lines as they are.

Add a headline helper above `getPhotoPanelState` and use it there:

```ts
type RunRow = { queuedAt: Date; status: string; output: unknown; error: string | null };
function runText(run: RunRow): string {
  const result = (run.output as { result?: unknown } | null)?.result;
  return typeof result === "string" ? result : run.error ?? "";
}
function runSummary(run: RunRow) {
  return { at: run.queuedAt, ok: run.status === "COMPLETED", headline: runText(run).split("\n")[0]?.trim() ?? "" };
}
```

In `getPhotoPanelState`, replace the `const result = …`, `const text = …` lines and the `lastRun:` value with `lastRun: run ? runSummary(run) : null,`.

Append the new actions at the end of the file:

```ts
export type PhotoRunSummary = { at: Date; ok: boolean; headline: string };
export type PhotoClientRow = {
  id: string;
  businessName: string;
  enrolled: boolean;
  checklist: PhotoChecklist;
  lastRun: PhotoRunSummary | null;
  pending: number;
};

const CHECKLIST_CLIENT_SELECT = {
  aiContext: true,
  services: true,
  serviceArea: true,
  address: true,
  clientDrive: true,
  project: { select: { googleDriveFolderId: true } },
  photoAutomationConfig: {
    select: { geoPoints: true, photosFolderId: true, wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
  },
} as const;

type ChecklistClient = {
  aiContext: string | null;
  services: string | null;
  serviceArea: string | null;
  address: string | null;
  clientDrive: string | null;
  project: { googleDriveFolderId: string | null } | null;
  photoAutomationConfig: {
    geoPoints: unknown;
    photosFolderId: string | null;
    wpSiteUrl: string | null;
    wpUsername: string | null;
    wpAppPasswordEnc: string | null;
  } | null;
};

function checklistFor(c: ChecklistClient, gbpLinked: boolean | null): PhotoChecklist {
  const cfg = c.photoAutomationConfig;
  return photoSetupChecklist({
    aiContext: c.aiContext,
    services: c.services,
    serviceArea: c.serviceArea,
    address: c.address,
    geoPoints: cfg?.geoPoints ?? [],
    photosFolderId: cfg?.photosFolderId ?? null,
    projectDriveFolderId: c.project?.googleDriveFolderId ?? null,
    clientDrive: c.clientDrive,
    gbpLinked,
    wpConfigured: !!cfg && !!getWpCreds(cfg),
  });
}

/** Tools → Photos overview: one row per active client, batched (no per-client queries). */
export async function listPhotoClients(): Promise<{ automationId: string | null; rows: PhotoClientRow[] }> {
  await requireAdminOrManager();
  const automation = await prisma.automation.findUnique({ where: { key: PHOTO_AUTOMATION_KEY }, select: { id: true } });
  const [clients, enrollments, pendingGroups, runs, linkage, activeMagnet] = await Promise.all([
    prisma.clientAccount.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, businessName: true, magnetClientId: true, ...CHECKLIST_CLIENT_SELECT },
      orderBy: { businessName: "asc" },
    }),
    automation
      ? prisma.automationClient.findMany({ where: { automationId: automation.id }, select: { clientAccountId: true, enabled: true } })
      : [],
    prisma.photoCandidate.groupBy({ by: ["clientAccountId", "status"], _count: { _all: true } }),
    automation
      ? prisma.skillRun.findMany({
          where: { automationId: automation.id },
          orderBy: { queuedAt: "desc" },
          distinct: ["clientAccountId"],
          select: { clientAccountId: true, queuedAt: true, status: true, output: true, error: true },
        })
      : [],
    isGbpConfigured() ? resolveGbpLinkage().catch(() => null) : null,
    isMagnetConfigured()
      ? magnetQuery<{ id: number }>("SELECT id FROM clients WHERE client_status IS DISTINCT FROM false")
          .then((r) => new Set(r.map((x) => x.id)))
          .catch(() => null)
      : null,
  ]);

  const enrolled = new Set(enrollments.filter((e) => e.enabled).map((e) => e.clientAccountId));
  const hasPhotos = new Set(pendingGroups.map((g) => g.clientAccountId));
  const pending = new Map<string, number>();
  for (const g of pendingGroups) {
    if (g.status === "PENDING_APPROVAL") pending.set(g.clientAccountId, g._count._all);
  }
  const lastRun = new Map(runs.filter((r) => r.clientAccountId).map((r) => [r.clientAccountId as string, runSummary(r)]));

  const rows = clients
    .filter(
      (c) =>
        enrolled.has(c.id) ||
        hasPhotos.has(c.id) ||
        activeMagnet == null ||
        (c.magnetClientId != null && activeMagnet.has(c.magnetClientId))
    )
    .map((c) => ({
      id: c.id,
      businessName: c.businessName,
      enrolled: enrolled.has(c.id),
      checklist: checklistFor(c, linkage ? (linkage.locationsByClient.get(c.id)?.length ?? 0) > 0 : null),
      lastRun: lastRun.get(c.id) ?? null,
      pending: pending.get(c.id) ?? 0,
    }));
  return { automationId: automation?.id ?? null, rows };
}

/** Same checklist for one client (detail view). */
export async function getPhotoClientChecklist(clientAccountId: string): Promise<PhotoChecklist> {
  await requireAdminOrManager();
  const c = await prisma.clientAccount.findUniqueOrThrow({ where: { id: clientAccountId }, select: CHECKLIST_CLIENT_SELECT });
  const gbpLinked = isGbpConfigured()
    ? await getClientGbpLocationNames(clientAccountId).then((n) => n.length > 0).catch(() => null)
    : null;
  return checklistFor(c, gbpLinked);
}

/** The client's last 10 photo runs, newest first, with the full result text. */
export async function listPhotoRuns(clientAccountId: string) {
  await requireAdminOrManager();
  const automation = await prisma.automation.findUnique({ where: { key: PHOTO_AUTOMATION_KEY }, select: { id: true } });
  if (!automation) return [];
  const runs = await prisma.skillRun.findMany({
    where: { automationId: automation.id, clientAccountId },
    orderBy: { queuedAt: "desc" },
    take: 10,
    select: { id: true, queuedAt: true, status: true, output: true, error: true, durationMs: true },
  });
  return runs.map((r) => ({
    id: r.id,
    at: r.queuedAt,
    status: r.status as string,
    ok: r.status === "COMPLETED",
    text: runText(r),
    durationMs: r.durationMs,
  }));
}

/** Run now for one client. Same path as the Automations page (respects auto-publish). */
export async function runPhotoClientNow(clientAccountId: string): Promise<{ ok: boolean; message: string }> {
  await requireAdminOrManager();
  const automation = await prisma.automation.findUnique({ where: { key: PHOTO_AUTOMATION_KEY }, select: { id: true } });
  if (!automation) return { ok: false, message: "The Photo Optimization automation isn't set up yet." };
  const res = await runAutomationClientNow(automation.id, clientAccountId);
  revalidatePhotos();
  return res;
}
```

Note: if `tsc` reports `skillRun.automationId` doesn't exist in `findMany`'s `where`, check `getPhotoPanelState`. It already filters `skillRun` by `automationId`, so the field exists.

- [ ] **Step 4: Run tests, typecheck**

Run: `npx jest src/actions/__tests__/photos.test.ts src/lib/photos && npx tsc --noEmit`
Expected: all PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/actions/photos.ts src/actions/__tests__/photos.test.ts
git commit -m "feat(photos): actions for the Tools → Photos page

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Move the photos table into a reusable component

**Files:**
- Create: `src/components/tools/photos/PhotoResultsTable.tsx`
- Modify: `src/components/tools/gbp/GbpManagerView.tsx` (line 32 import, line 658 render)
- Delete: `src/components/tools/gbp/GbpPhotosTab.tsx`

**Interfaces:**
- Produces: `export function PhotoResultsTable({ clientId, enrolled, reloadKey }: { clientId: string; enrolled: boolean; reloadKey: number })`. Bumping `reloadKey` refetches (used after Run now).

- [ ] **Step 1: Create `PhotoResultsTable.tsx` from `GbpPhotosTab.tsx`**

Copy `src/components/tools/gbp/GbpPhotosTab.tsx` to `src/components/tools/photos/PhotoResultsTable.tsx`, then make exactly these edits:

1. Imports: drop `Link`, `formatDistanceToNow`, `ExternalLink`, `Switch`, `Tooltip*`, `LsaPanel`, and `getPhotoPanelState` / `setPhotoEnrollment` from the actions import. Keep `format`.
2. Delete `type Panel = …`.
3. Replace the component signature, state and loaders (from the `/* Results of …` comment through the `useEffect`) with:

```tsx
/* Photo Optimization results for one client: approve, reject, retry, restore,
   usage + notes, CSV. Shown on Tools → Photos. */
export function PhotoResultsTable({ clientId, enrolled, reloadKey }: { clientId: string; enrolled: boolean; reloadKey: number }) {
  const [rows, setRows] = useState<PhotoCandidate[] | null>(null);
  const [filter, setFilter] = useState<Filter>("pending");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, startBusy] = useTransition();

  const reload = useCallback(async () => {
    setRows(await listPhotoCandidates(clientId));
    setSelected(new Set());
  }, [clientId]);

  useEffect(() => {
    let live = true;
    listPhotoCandidates(clientId).then((r) => { if (live) setRows(r); });
    return () => { live = false; };
  }, [clientId, reloadKey]);
```

4. Change the loading guard to `if (!rows) {`.
5. Delete everything from `const switchDisabled = …` through the closing `</LsaPanel>` (the status strip). The returned JSX now starts with the filter row `<div className="flex flex-wrap items-center gap-1.5">`.
6. In the empty state, replace the `panel.enrolled ? … : …` text with:

```tsx
{enrolled
  ? "New picks appear after the next run. Use Run now above to test it."
  : "Turn the photo automation on for this client to start."}
```

Everything else (filters, CSV, table, row actions) stays exactly as it was.

- [ ] **Step 2: Replace the GBP Photos tab with a link card**

In `GbpManagerView.tsx`, remove `import { GbpPhotosTab } from "./GbpPhotosTab";`, add `import Link from "next/link";` if it isn't imported yet, and replace line 658 with:

```tsx
{tab === "photos" && (
  <EmptyPanel
    icon={Images}
    title="Photos moved to Tools → Photos"
    sub="Approve, publish and run Photo Optimization for this client on its own page."
    action={
      <Button asChild size="sm" className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white">
        <Link href={`/tools/photos?client=${client.id}`}>Open Photos</Link>
      </Button>
    }
  />
)}
```

(`EmptyPanel({ icon, title, sub, action })`, `Images` and `Button` already exist in that file.)

- [ ] **Step 3: Delete the old file and check**

```bash
git rm src/components/tools/gbp/GbpPhotosTab.tsx
npx tsc --noEmit && npx eslint src/components/tools/photos src/components/tools/gbp
```
Expected: no errors (`PhotoResultsTable` is unused until Task 4, which is fine).

- [ ] **Step 4: Commit**

```bash
git add src/components/tools/photos/PhotoResultsTable.tsx src/components/tools/gbp/GbpManagerView.tsx
git commit -m "refactor(photos): move the photos table out of Tools → GBP

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Tools → Photos page, views and sidebar link

**Files:**
- Create: `src/components/tools/photos/ChecklistChips.tsx`
- Create: `src/components/tools/photos/PhotoClientDetail.tsx`
- Create: `src/components/tools/photos/PhotosToolView.tsx`
- Create: `src/app/(dashboard)/tools/photos/page.tsx`
- Modify: `src/components/shared/sidebar.tsx:287-292`

**Interfaces:**
- Consumes: `listPhotoClients`, `getPhotoClientChecklist`, `listPhotoRuns`, `runPhotoClientNow`, `getPhotoPanelState`, `setPhotoEnrollment`, `PhotoClientRow` (Task 2); `PhotoChecklist` (Task 1); `PhotoResultsTable` (Task 3); `PhotoSettingsSheet` (`@/components/automations/PhotoSettingsSheet`, props `{ clientAccountId, clientName, open, onOpenChange }`); `ClientSelect` (`@/components/tools/content/ClientSelect`, props `{ value, onChange, clients }`); `LsaPanel` (`@/components/lsa/lsa-ui`, props `{ bodyClassName, children }`).

- [ ] **Step 1: `ChecklistChips.tsx`**

```tsx
"use client";

import { Check, X, HelpCircle, Sparkles } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { PhotoChecklist, ChecklistState } from "@/lib/photos/checklist";

const CHIP: Record<ChecklistState, string> = {
  ok: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
  fallback: "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25",
  missing: "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25",
  unknown: "bg-muted text-muted-foreground ring-border/60",
};
const ICON = { ok: Check, fallback: Sparkles, missing: X, unknown: HelpCircle };

/** One chip per setup item; optional items that are missing render muted, not red. */
export function ChecklistChips({ checklist, compact }: { checklist: PhotoChecklist; compact?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1">
      {checklist.items.map((it) => {
        const state: ChecklistState = !it.required && it.state === "missing" ? "unknown" : it.state;
        const Icon = ICON[state];
        return (
          <Tooltip key={it.key}>
            <TooltipTrigger asChild>
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${CHIP[state]}`}>
                <Icon className="h-3 w-3" />
                {!compact && it.label}
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-[260px]">
              <p className="font-semibold">{it.label}</p>
              <p>{it.hint}</p>
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
```

- [ ] **Step 2: `PhotoClientDetail.tsx`**

```tsx
"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { format, formatDistanceToNow } from "date-fns";
import { ChevronLeft, ExternalLink, Loader2, Play, Settings2, CheckCircle2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { LsaPanel } from "@/components/lsa/lsa-ui";
import { PhotoSettingsSheet } from "@/components/automations/PhotoSettingsSheet";
import { ClientSelect } from "@/components/tools/content/ClientSelect";
import {
  getPhotoPanelState, getPhotoClientChecklist, listPhotoRuns, runPhotoClientNow, setPhotoEnrollment,
} from "@/actions/photos";
import type { PhotoChecklist } from "@/lib/photos/checklist";
import { ChecklistChips } from "./ChecklistChips";
import { PhotoResultsTable } from "./PhotoResultsTable";

type Panel = Awaited<ReturnType<typeof getPhotoPanelState>>;
type Run = Awaited<ReturnType<typeof listPhotoRuns>>[number];

export function PhotoClientDetail({
  clientId, clients, canManageSchedule, onPick, onBack, onChanged,
}: {
  clientId: string;
  clients: { id: string; businessName: string }[];
  canManageSchedule: boolean;
  onPick: (id: string) => void;
  onBack: () => void;
  onChanged: () => void;
}) {
  const name = clients.find((c) => c.id === clientId)?.businessName ?? "Client";
  const [panel, setPanel] = useState<Panel | null>(null);
  const [checklist, setChecklist] = useState<PhotoChecklist | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, startBusy] = useTransition();
  const [running, startRunning] = useTransition();

  const load = useCallback(async () => {
    const [p, c, r] = await Promise.all([getPhotoPanelState(clientId), getPhotoClientChecklist(clientId), listPhotoRuns(clientId)]);
    setPanel(p);
    setChecklist(c);
    setRuns(r);
  }, [clientId]);

  useEffect(() => {
    setPanel(null);
    load();
  }, [load]);

  function toggle(v: boolean) {
    startBusy(async () => {
      const res = await setPhotoEnrollment(clientId, v);
      if (res.ok) toast.success(v ? "Photo automation on for this client" : "Photo automation off for this client");
      else toast.error(res.error);
      await load();
      onChanged();
    });
  }

  function runNow() {
    startRunning(async () => {
      const res = await runPhotoClientNow(clientId);
      (res.ok ? toast.success : toast.error)(res.message.split("\n")[0] || (res.ok ? "Run finished" : "Run failed"));
      await load();
      setReloadKey((k) => k + 1);
      onChanged();
    });
  }

  const runDisabled = running || !panel?.automation || !panel?.hasContext;
  const runHint = !panel?.automation
    ? "The Photo Optimization automation isn't set up yet."
    : !panel?.hasContext ? "Add this client's AI Context first (Clients page → Brain)." : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onBack} className="inline-flex items-center gap-1 text-[12.5px] font-medium text-muted-foreground hover:text-foreground transition-colors">
          <ChevronLeft className="h-4 w-4" />All clients
        </button>
        <ClientSelect value={clientId} onChange={onPick} clients={clients} className="w-72" />
      </div>

      <LsaPanel bodyClassName="p-4 space-y-3">
        {!panel || !checklist ? (
          <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <h2 className="text-[16px] font-bold tracking-tight">{name}</h2>
              <label className="inline-flex items-center gap-2.5 cursor-pointer">
                <Switch checked={panel.enrolled} disabled={busy || !panel.automation || (!panel.enrolled && !panel.hasContext)} onCheckedChange={toggle} />
                <span className="text-[13px] font-semibold">Automation {panel.enrolled ? "on" : "off"}</span>
              </label>
              <span className="text-[12.5px] text-muted-foreground">{panel.autoPublish ? "Auto-publish" : "Approval required"}</span>
              <span className="text-[12.5px] text-muted-foreground">
                {panel.lastRun ? <>Last run {formatDistanceToNow(new Date(panel.lastRun.at), { addSuffix: true })}</> : "Not run yet"}
              </span>
              {panel.automation?.enabled && panel.automation.nextRunAt && (
                <span className="text-[12.5px] text-muted-foreground">Next run {format(new Date(panel.automation.nextRunAt), "MMM d")}</span>
              )}
              <div className="ml-auto flex items-center gap-2">
                {canManageSchedule && (
                  <Link href="/automations/photo-optimization" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline">
                    Automation schedule <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                )}
                <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => setSettingsOpen(true)}>
                  <Settings2 className="h-3.5 w-3.5" />Settings
                </Button>
                <Button size="sm" className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white" disabled={runDisabled} title={runHint ?? undefined} onClick={runNow}>
                  {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                  {running ? "Running… usually 2 to 5 min" : "Run now"}
                </Button>
              </div>
            </div>
            <ChecklistChips checklist={checklist} />
            {panel.lastRun?.headline && (
              <p className={`text-[12.5px] ${panel.lastRun.ok ? "text-muted-foreground" : "text-rose-600 dark:text-rose-300"}`}>{panel.lastRun.headline}</p>
            )}
          </>
        )}
      </LsaPanel>

      <PhotoResultsTable clientId={clientId} enrolled={panel?.enrolled ?? false} reloadKey={reloadKey} />

      <section className="space-y-2">
        <h3 className="text-[13px] font-semibold">Run history</h3>
        {runs.length === 0 ? (
          <p className="text-[12.5px] text-muted-foreground">No runs yet.</p>
        ) : (
          <div className="rounded-2xl border border-border/60 divide-y divide-border/50">
            {runs.map((r) => (
              <button key={r.id} onClick={() => setOpenRun(openRun === r.id ? null : r.id)} className="w-full p-3 text-left hover:bg-muted/30">
                <div className="flex items-center gap-2.5 text-[12.5px]">
                  {r.ok ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" />}
                  <span className="tabular-nums text-muted-foreground whitespace-nowrap">{format(new Date(r.at), "MMM d, h:mm a")}</span>
                  <span className="truncate">{r.text.split("\n")[0] || r.status}</span>
                  {r.durationMs != null && <span className="ml-auto tabular-nums text-muted-foreground">{Math.round(r.durationMs / 1000)}s</span>}
                </div>
                {openRun === r.id && r.text && (
                  <pre className="mt-2 whitespace-pre-wrap text-[12px] text-muted-foreground font-sans">{r.text}</pre>
                )}
              </button>
            ))}
          </div>
        )}
      </section>

      <PhotoSettingsSheet
        clientAccountId={clientId}
        clientName={name}
        open={settingsOpen}
        onOpenChange={(o) => { setSettingsOpen(o); if (!o) { load(); onChanged(); } }}
      />
    </div>
  );
}
```

- [ ] **Step 3: `PhotosToolView.tsx`**

```tsx
"use client";

import { useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { Images, Loader2, Play, Search, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { PhotoSettingsSheet } from "@/components/automations/PhotoSettingsSheet";
import { listPhotoClients, runPhotoClientNow, setPhotoEnrollment, type PhotoClientRow } from "@/actions/photos";
import { ChecklistChips } from "./ChecklistChips";
import { PhotoClientDetail } from "./PhotoClientDetail";

type Filter = "all" | "enrolled" | "setup";
const FILTERS: [Filter, string][] = [["all", "All"], ["enrolled", "On"], ["setup", "Needs setup"]];

export function PhotosToolView({
  initialRows, automationReady, initialClientId, canManageSchedule,
}: {
  initialRows: PhotoClientRow[];
  automationReady: boolean;
  initialClientId: string | null;
  canManageSchedule: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [rows, setRows] = useState(initialRows);
  const [clientId, setClientId] = useState<string | null>(initialClientId);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [settingsFor, setSettingsFor] = useState<PhotoClientRow | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();

  const clients = useMemo(() => rows.map((r) => ({ id: r.id, businessName: r.businessName })), [rows]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!q || r.businessName.toLowerCase().includes(q)) &&
        (filter === "all" || (filter === "enrolled" ? r.enrolled : !r.checklist.ready))
    );
  }, [rows, query, filter]);

  async function refresh() {
    setRows((await listPhotoClients()).rows);
  }
  function open(id: string | null) {
    setClientId(id);
    router.replace(id ? `${pathname}?client=${id}` : pathname, { scroll: false });
  }
  function toggle(r: PhotoClientRow, v: boolean) {
    startBusy(async () => {
      const res = await setPhotoEnrollment(r.id, v);
      if (!res.ok) toast.error(res.error);
      await refresh();
    });
  }
  async function runNow(r: PhotoClientRow) {
    setRunningId(r.id);
    try {
      const res = await runPhotoClientNow(r.id);
      (res.ok ? toast.success : toast.error)(`${r.businessName}: ${res.message.split("\n")[0] || (res.ok ? "done" : "failed")}`);
      await refresh();
    } finally {
      setRunningId(null);
    }
  }

  if (clientId) {
    return (
      <PhotoClientDetail
        clientId={clientId}
        clients={clients}
        canManageSchedule={canManageSchedule}
        onPick={open}
        onBack={() => open(null)}
        onChanged={refresh}
      />
    );
  }

  return (
    <div className="space-y-4">
      {!automationReady && (
        <p className="rounded-xl bg-amber-500/12 px-4 py-3 text-[12.5px] text-amber-700 dark:text-amber-300 ring-1 ring-inset ring-amber-500/25">
          The Photo Optimization automation isn&apos;t set up yet, so Run now and the on/off switch are disabled.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search clients" className="h-9 pl-8 text-[13px]" />
        </div>
        {FILTERS.map(([f, label]) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`rounded-lg px-3 py-1.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${filter === f ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>
            {label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-16 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/20">
            <Images className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
          </span>
          <p className="mt-3 text-[14px] font-semibold">No clients match</p>
        </div>
      ) : (
        <div className="analytics-table-scroll overflow-auto rounded-2xl border border-border/60 max-h-[75vh]">
          <table className="w-full min-w-[980px] text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="text-left text-[10.5px] uppercase tracking-wide text-muted-foreground">
                <th className="p-2.5">Client</th>
                <th className="p-2.5">On</th>
                <th className="p-2.5">Setup</th>
                <th className="p-2.5">Last run</th>
                <th className="p-2.5 text-center">Pending</th>
                <th className="p-2.5" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} onClick={() => open(r.id)} className="cursor-pointer border-t border-border/50 align-top hover:bg-muted/30">
                  <td className="p-2.5 font-medium">{r.businessName}</td>
                  <td className="p-2.5" onClick={(e) => e.stopPropagation()}>
                    <Switch checked={r.enrolled} disabled={busy || !automationReady || (!r.enrolled && r.checklist.items[0].state === "missing")} onCheckedChange={(v) => toggle(r, v)} />
                  </td>
                  <td className="p-2.5"><ChecklistChips checklist={r.checklist} compact /></td>
                  <td className="p-2.5 max-w-[340px]">
                    {r.lastRun ? (
                      <>
                        <span className="text-muted-foreground">{formatDistanceToNow(new Date(r.lastRun.at), { addSuffix: true })}</span>
                        {r.lastRun.headline && (
                          <p className={`line-clamp-2 ${r.lastRun.ok ? "" : "text-rose-600 dark:text-rose-300"}`}>{r.lastRun.headline}</p>
                        )}
                      </>
                    ) : <span className="text-muted-foreground">Not run yet</span>}
                  </td>
                  <td className="p-2.5 text-center tabular-nums">
                    {r.pending > 0 ? (
                      <span className="inline-flex rounded-full bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-300 ring-1 ring-inset ring-amber-500/25">{r.pending}</span>
                    ) : <span className="text-muted-foreground/60">0</span>}
                  </td>
                  <td className="p-2.5 whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                    <Button size="icon" variant="ghost" className="h-8 w-8" title="Photo settings" onClick={() => setSettingsFor(r)}>
                      <Settings2 className="h-4 w-4" />
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 gap-1.5"
                      disabled={!automationReady || runningId !== null || r.checklist.items[0].state === "missing"}
                      onClick={() => runNow(r)}>
                      {runningId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                      {runningId === r.id ? "Running…" : "Run now"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {settingsFor && (
        <PhotoSettingsSheet
          clientAccountId={settingsFor.id}
          clientName={settingsFor.businessName}
          open
          onOpenChange={(o) => { if (!o) { setSettingsFor(null); refresh(); } }}
        />
      )}
    </div>
  );
}
```

(`checklist.items[0]` is the AI Context item. Task 1 fixes the order, and runs refuse clients without it.)

- [ ] **Step 4: `page.tsx`**

```tsx
// src/app/(dashboard)/tools/photos/page.tsx
import { Images } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { listPhotoClients } from "@/actions/photos";
import { PhotosToolView } from "@/components/tools/photos/PhotosToolView";

export const dynamic = "force-dynamic";

export default async function PhotosPage({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  const { role } = await requireAdminOrManager(); // any team role (blocks CLIENT)
  const [{ client }, { automationId, rows }] = await Promise.all([searchParams, listPhotoClients()]);
  const initialClientId = client && rows.some((r) => r.id === client) ? client : null;

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8 space-y-6">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-600 dark:text-emerald-400">
            <Images className="h-3.5 w-3.5" />
            Tools · Photos
          </p>
          <div className="flex-1 h-px bg-gradient-to-r from-emerald-500/40 via-border/60 to-transparent" />
        </div>
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight leading-none">Photos</h1>
          <p className="mt-2 max-w-2xl text-[13.5px] text-muted-foreground leading-relaxed">
            Photo Optimization for every client: check the setup, run it, and approve the photos it picks for GBP and the website.
          </p>
        </div>
      </header>

      <PhotosToolView
        initialRows={rows}
        automationReady={!!automationId}
        initialClientId={initialClientId}
        canManageSchedule={role === "ADMIN" || role === "MANAGER"}
      />
    </div>
  );
}
```

- [ ] **Step 5: Sidebar link**

In `src/components/shared/sidebar.tsx`, change the `isTeam` block to:

```tsx
    ...(isTeam
      ? [
          { title: "Content", href: "/tools/content", icon: Newspaper },
          { title: "Photos", href: "/tools/photos", icon: Images },
          { title: "Vault", href: "/tools/vault", icon: KeyRound },
        ]
      : []),
```

Add `Images` to the `lucide-react` import in that file if it isn't there yet. Update the comment above `toolsItems` to: `// Tools — LSA/GBP are admin/manager only; Content, Photos and the Vault are for the whole team (Blog settings + reveal tiers are enforced server-side).`

- [ ] **Step 6: Check**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add "src/app/(dashboard)/tools/photos/page.tsx" src/components/tools/photos src/components/shared/sidebar.tsx
git commit -m "feat(photos): Tools → Photos page for the whole team

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Docs + final verification

**Files:**
- Modify: `CLAUDE.md` (Photo Optimization → **UI** bullet)

- [ ] **Step 1: Update CLAUDE.md**

Replace the Photo Optimization **UI** bullet with:

```markdown
- **UI**: **Tools → Photos** (`/tools/photos`, every team role; `src/components/tools/photos/`): an overview of every active client (on/off, setup checklist from `src/lib/photos/checklist.ts` that mirrors `buildRunContext`'s blocks, last run, pending count, Photo settings gear, Run now) and a per-client detail (status bar, Run now via `runPhotoClientNow` → `runAutomationClientNow`, the results table `PhotoResultsTable`: approve/reject/retry/restore, usage checkboxes, notes, CSV; last 10 runs). The per-client **Photo settings** sheet is also on Automations → Clients. Tools → GBP → Photos now links here. Members can edit every photo setting (the actions use `requireAdminOrManager`, which allows MEMBER); the global schedule stays in Automations (admin/manager).
```

- [ ] **Step 2: Full check**

Run: `npx jest src/lib/photos src/actions/__tests__/photos.test.ts && npx tsc --noEmit && npm run lint`
Expected: all PASS, no errors.

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: Tools → Photos in CLAUDE.md

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 4: Hand off for visual check**

Tell the user to run `npm run dev`, open `/tools/photos` as an ADMIN and as a MEMBER, in light and dark mode, and check:
1. The overview lists clients with chips.
2. Clicking a row opens the detail and the URL gets `?client=`.
3. Run now and the switch work.
4. Tools → GBP → Photos shows the link card.
