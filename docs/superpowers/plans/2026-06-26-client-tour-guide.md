# Client Tour Guide Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give CLIENT users a route-aware guided tour (Dashboard → inside a Project → My Plan) that auto-runs once for genuinely new clients, leaves a durable getting-started checklist on the dashboard, and is replayable anytime from the sidebar.

**Architecture:** A Zustand store holds tour run-state; a `ClientTourProvider` mounted once in the dashboard layout (CLIENT-only) survives client-side navigation and auto-starts the tour when the server says the client is new. A custom `ClientTour` renderer drives a step catalog — navigating between routes, locating `data-tour`-tagged targets (auto-skipping absent ones), and painting a dimmed spotlight + popover themed to the app. Server actions own the new-user heuristic, the seen-flag, and the live checklist state. No team-side behavior changes.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript (strict), Prisma 7 + PostgreSQL, Zustand, Tailwind v4, Jest (server-action tests).

---

## File Structure

**New files**
- `src/actions/client-tour.ts` — server actions: `getClientTourState`, `markClientTourSeen`, `getClientChecklist` (+ exported types).
- `src/stores/use-client-tour.ts` — Zustand store for tour run-state.
- `src/lib/tour/client-tour-steps.ts` — the step catalog + `buildClientTourSteps`.
- `src/components/tour/ClientTour.tsx` — spotlight + popover renderer.
- `src/components/tour/ClientTourProvider.tsx` — mount point; fetches state, auto-starts, renders `ClientTour`.
- `src/components/tour/TourHelpButton.tsx` — sidebar "Take the tour" replay button.
- `src/components/dashboard/ClientGettingStartedCard.tsx` — durable checklist card.
- `src/actions/__tests__/client-tour.test.ts` — Jest tests for the server actions.

**Modified files**
- `prisma/schema.prisma` — add `User.clientTourSeenAt`.
- `prisma/migrations/<ts>_add_client_tour_seen/migration.sql` — generated.
- `src/app/(dashboard)/layout.tsx` — mount `ClientTourProvider` for CLIENT.
- `src/components/shared/sidebar-footer.tsx` — add `TourHelpButton` (CLIENT only).
- `src/components/project/project-page-tabs.tsx` — `data-tour` on tab buttons + header buttons.
- `src/components/plan/PlanView.tsx` — `data-tour` on services / billing summary / add-service.
- `src/app/(dashboard)/dashboard/page.tsx` — `data-tour` hooks + mount `ClientGettingStartedCard`.

---

## Task 1: Schema — `clientTourSeenAt` on User

**Files:**
- Modify: `prisma/schema.prisma` (User model, around line 35)
- Create (generated): `prisma/migrations/<timestamp>_add_client_tour_seen/migration.sql`

- [ ] **Step 1: Add the column to the User model**

In `prisma/schema.prisma`, inside `model User { ... }`, add the field after `updatedAt`:

```prisma
  updatedAt DateTime @updatedAt

  // Set the first time a CLIENT user finishes OR skips the guided product
  // tour. Null = never seen → eligible for auto-start (see getClientTourState).
  clientTourSeenAt DateTime?
```

- [ ] **Step 2: Validate the schema**

Run: `npx prisma validate`
Expected: `The schema at prisma\schema.prisma is valid 🚀`

- [ ] **Step 3: Create + apply the migration against the shadow DB**

Run: `npx prisma migrate dev --name add_client_tour_seen`
Expected: migration created under `prisma/migrations/`, applied to the dev DB, and `✔ Generated Prisma Client`. (Uses `SHADOW_DATABASE_URL` = `mm_shadow` per CLAUDE.md.)

- [ ] **Step 4: Confirm the generated SQL**

Open the new `migration.sql`. Expected content:

```sql
-- AlterTable
ALTER TABLE "User" ADD COLUMN "clientTourSeenAt" TIMESTAMP(3);
```

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(tour): add User.clientTourSeenAt for client tour"
```

---

## Task 2: Server actions + tests (`client-tour.ts`)

**Files:**
- Create: `src/actions/client-tour.ts`
- Test: `src/actions/__tests__/client-tour.test.ts`

Reuses `getOnboardingSummary` (exported action in `src/actions/onboarding.ts`) so we never re-export the private `computeOnboardingCounts` helper out of that `"use server"` module.

- [ ] **Step 1: Write the server actions**

Create `src/actions/client-tour.ts`:

```ts
"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getOnboardingSummary } from "./onboarding";

export interface ClientTourState {
  /** True only for a CLIENT who has never seen the tour AND whose boards are
   *  still empty (no task cards on any assigned project). */
  shouldAutoStart: boolean;
  /** ISO timestamp of when they finished/skipped, or null. */
  seenAt: string | null;
  /** The project the tour walks through — prefers one still ONBOARDING. Null
   *  when the client has no assigned projects (project phase is then skipped). */
  primaryProjectId: string | null;
}

export interface ClientChecklist {
  setupComplete: boolean;
  boardSeen: boolean;
  requestSubmitted: boolean;
  hasApprovals: boolean;
}

const EMPTY_STATE: ClientTourState = {
  shouldAutoStart: false,
  seenAt: null,
  primaryProjectId: null,
};

/** Resolve auto-start eligibility + the primary project for the tour. */
export async function getClientTourState(): Promise<ClientTourState> {
  const session = await auth();
  if (!session?.user?.id) return EMPTY_STATE;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true, clientTourSeenAt: true },
  });
  if (!user || user.role !== "CLIENT") return EMPTY_STATE;

  const projects = await prisma.project.findMany({
    where: { clientUsers: { some: { id: session.user.id } } },
    select: { id: true, status: true },
    orderBy: { createdAt: "asc" },
  });

  const seenAt = user.clientTourSeenAt?.toISOString() ?? null;

  if (projects.length === 0) {
    // No projects: still let a never-seen client get the dashboard-only tour.
    return {
      shouldAutoStart: user.clientTourSeenAt == null,
      seenAt,
      primaryProjectId: null,
    };
  }

  const projectIds = projects.map((p) => p.id);
  const taskCount = await prisma.task.count({
    where: { projectId: { in: projectIds } },
  });
  const boardsEmpty = taskCount === 0;

  const primary =
    projects.find((p) => p.status === "ONBOARDING") ?? projects[0];

  return {
    shouldAutoStart: user.clientTourSeenAt == null && boardsEmpty,
    seenAt,
    primaryProjectId: primary.id,
  };
}

/** Mark the tour seen (on finish OR skip). Idempotent. CLIENT only. */
export async function markClientTourSeen(): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) return;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true, clientTourSeenAt: true },
  });
  if (!user || user.role !== "CLIENT" || user.clientTourSeenAt != null) return;

  await prisma.user.update({
    where: { id: session.user.id },
    data: { clientTourSeenAt: new Date() },
  });
}

const EMPTY_CHECKLIST: ClientChecklist = {
  setupComplete: true,
  boardSeen: false,
  requestSubmitted: false,
  hasApprovals: false,
};

/** Live-computed getting-started checklist flags. CLIENT only. */
export async function getClientChecklist(): Promise<ClientChecklist> {
  const session = await auth();
  if (!session?.user?.id) return EMPTY_CHECKLIST;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (!user || user.role !== "CLIENT") return EMPTY_CHECKLIST;

  const projects = await prisma.project.findMany({
    where: { clientUsers: { some: { id: session.user.id } } },
    select: { id: true },
  });
  const projectIds = projects.map((p) => p.id);
  if (projectIds.length === 0) return EMPTY_CHECKLIST;

  const [taskCount, requestCount, approvalCount] = await Promise.all([
    prisma.task.count({ where: { projectId: { in: projectIds } } }),
    prisma.task.count({
      where: {
        creatorId: session.user.id,
        subproject: { isClientRequests: true },
      },
    }),
    prisma.approvalBoard.count({
      where: { projectId: { in: projectIds }, archived: false },
    }),
  ]);

  // Setup is complete when no project has any undecided onboarding step left
  // (pending === 0). getOnboardingSummary returns null only when access fails.
  let setupComplete = true;
  for (const id of projectIds) {
    const counts = await getOnboardingSummary(id);
    if (counts && counts.pending > 0) {
      setupComplete = false;
      break;
    }
  }

  return {
    setupComplete,
    boardSeen: taskCount > 0,
    requestSubmitted: requestCount > 0,
    hasApprovals: approvalCount > 0,
  };
}
```

- [ ] **Step 2: Write the failing tests**

Create `src/actions/__tests__/client-tour.test.ts`:

```ts
import {
  getClientTourState,
  markClientTourSeen,
  getClientChecklist,
} from "@/actions/client-tour";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getOnboardingSummary } from "@/actions/onboarding";

jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/actions/onboarding", () => ({ getOnboardingSummary: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(), update: jest.fn() },
    project: { findMany: jest.fn() },
    task: { count: jest.fn() },
    approvalBoard: { count: jest.fn() },
  },
}));

const mockAuth = auth as jest.Mock;
const mockUserFind = prisma.user.findUnique as jest.Mock;
const mockUserUpdate = prisma.user.update as jest.Mock;
const mockProjectFind = prisma.project.findMany as jest.Mock;
const mockTaskCount = prisma.task.count as jest.Mock;
const mockApprovalCount = prisma.approvalBoard.count as jest.Mock;
const mockOnboardingSummary = getOnboardingSummary as jest.Mock;

beforeEach(() => jest.clearAllMocks());

// ── getClientTourState ──────────────────────────────────────────────
test("no session → inert state", async () => {
  mockAuth.mockResolvedValue(null);
  await expect(getClientTourState()).resolves.toEqual({
    shouldAutoStart: false,
    seenAt: null,
    primaryProjectId: null,
  });
});

test("non-client role → inert state", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "ADMIN", clientTourSeenAt: null });
  await expect(getClientTourState()).resolves.toEqual({
    shouldAutoStart: false,
    seenAt: null,
    primaryProjectId: null,
  });
});

test("new client, empty boards → auto-start, primary prefers ONBOARDING", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT", clientTourSeenAt: null });
  mockProjectFind.mockResolvedValue([
    { id: "p-active", status: "IN_PROGRESS" },
    { id: "p-onb", status: "ONBOARDING" },
  ]);
  mockTaskCount.mockResolvedValue(0);
  const r = await getClientTourState();
  expect(r.shouldAutoStart).toBe(true);
  expect(r.primaryProjectId).toBe("p-onb");
});

test("client with task cards → no auto-start", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT", clientTourSeenAt: null });
  mockProjectFind.mockResolvedValue([{ id: "p1", status: "IN_PROGRESS" }]);
  mockTaskCount.mockResolvedValue(4);
  const r = await getClientTourState();
  expect(r.shouldAutoStart).toBe(false);
  expect(r.primaryProjectId).toBe("p1");
});

test("already-seen client → no auto-start, seenAt returned", async () => {
  const when = new Date("2026-06-01T00:00:00.000Z");
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT", clientTourSeenAt: when });
  mockProjectFind.mockResolvedValue([{ id: "p1", status: "IN_PROGRESS" }]);
  mockTaskCount.mockResolvedValue(0);
  const r = await getClientTourState();
  expect(r.shouldAutoStart).toBe(false);
  expect(r.seenAt).toBe(when.toISOString());
});

test("client with no projects → auto-start when never seen, null primary", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT", clientTourSeenAt: null });
  mockProjectFind.mockResolvedValue([]);
  const r = await getClientTourState();
  expect(r).toEqual({
    shouldAutoStart: true,
    seenAt: null,
    primaryProjectId: null,
  });
});

// ── markClientTourSeen ──────────────────────────────────────────────
test("sets clientTourSeenAt for a never-seen client", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT", clientTourSeenAt: null });
  await markClientTourSeen();
  expect(mockUserUpdate).toHaveBeenCalledWith({
    where: { id: "u1" },
    data: { clientTourSeenAt: expect.any(Date) },
  });
});

test("no-op when already seen", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({
    role: "CLIENT",
    clientTourSeenAt: new Date(),
  });
  await markClientTourSeen();
  expect(mockUserUpdate).not.toHaveBeenCalled();
});

test("no-op for non-client", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "MEMBER", clientTourSeenAt: null });
  await markClientTourSeen();
  expect(mockUserUpdate).not.toHaveBeenCalled();
});

// ── getClientChecklist ──────────────────────────────────────────────
test("checklist reflects counts + onboarding completeness", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT" });
  mockProjectFind.mockResolvedValue([{ id: "p1" }]);
  mockTaskCount
    .mockResolvedValueOnce(3) // boardSeen
    .mockResolvedValueOnce(1); // requestSubmitted
  mockApprovalCount.mockResolvedValue(2);
  mockOnboardingSummary.mockResolvedValue({
    total: 5,
    completed: 3,
    skipped: 2,
    pending: 0,
  });
  await expect(getClientChecklist()).resolves.toEqual({
    setupComplete: true,
    boardSeen: true,
    requestSubmitted: true,
    hasApprovals: true,
  });
});

test("checklist setup incomplete when a project has pending steps", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT" });
  mockProjectFind.mockResolvedValue([{ id: "p1" }]);
  mockTaskCount.mockResolvedValueOnce(0).mockResolvedValueOnce(0);
  mockApprovalCount.mockResolvedValue(0);
  mockOnboardingSummary.mockResolvedValue({
    total: 5,
    completed: 1,
    skipped: 0,
    pending: 4,
  });
  const r = await getClientChecklist();
  expect(r.setupComplete).toBe(false);
  expect(r.boardSeen).toBe(false);
});
```

- [ ] **Step 3: Run the tests — verify they pass**

Run: `npx jest src/actions/__tests__/client-tour.test.ts`
Expected: all tests PASS. (If `getOnboardingSummary` import path differs, fix the mock path — it lives in `src/actions/onboarding.ts`.)

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/actions/client-tour.ts src/actions/__tests__/client-tour.test.ts
git commit -m "feat(tour): client tour state, seen-flag, and checklist actions"
```

---

## Task 3: Tour store + step catalog

**Files:**
- Create: `src/stores/use-client-tour.ts`
- Create: `src/lib/tour/client-tour-steps.ts`

- [ ] **Step 1: Write the Zustand store**

Create `src/stores/use-client-tour.ts`:

```ts
import { create } from "zustand";

interface ClientTourStore {
  running: boolean;
  stepIndex: number;
  primaryProjectId: string | null;
  start: () => void;
  stop: () => void;
  setStep: (i: number) => void;
  setPrimaryProject: (id: string | null) => void;
}

/** Run-state for the client guided tour. Lives outside React so the sidebar
 *  Help button and the dashboard checklist card can both start() it without
 *  prop-drilling, and so the route-aware renderer can read/advance it. */
export const useClientTour = create<ClientTourStore>((set) => ({
  running: false,
  stepIndex: 0,
  primaryProjectId: null,
  start: () => set({ running: true, stepIndex: 0 }),
  stop: () => set({ running: false, stepIndex: 0 }),
  setStep: (i) => set({ stepIndex: i }),
  setPrimaryProject: (id) => set({ primaryProjectId: id }),
}));
```

- [ ] **Step 2: Write the step catalog**

Create `src/lib/tour/client-tour-steps.ts`:

```ts
// The client guided-tour script. Three phases across three routes. Each step
// targets a real element tagged `data-tour="<target>"`; absent targets are
// auto-skipped by the renderer. Project-phase steps are dropped entirely when
// the client has no primary project.

export interface TourStepDef {
  key: string;
  /** Route string, or a builder from the primary project id (project phase). */
  route: string | ((projectId: string) => string);
  /** `data-tour` value to highlight, or null for a centered card. */
  target: string | null;
  phase: "dashboard" | "project" | "plan" | "end";
  title: string;
  body: string;
}

export interface ResolvedStep {
  key: string;
  route: string | null;
  target: string | null;
  title: string;
  body: string;
}

const STEPS: TourStepDef[] = [
  // ── Phase A: Dashboard ──────────────────────────────────────────
  {
    key: "welcome",
    route: "/dashboard",
    target: null,
    phase: "dashboard",
    title: "Welcome to your portal 👋",
    body: "Here's a quick 30-second tour of how to work with us. You can skip anytime.",
  },
  {
    key: "snapshot",
    route: "/dashboard",
    target: "dash-snapshot",
    phase: "dashboard",
    title: "Your snapshot",
    body: "At a glance: how your projects are tracking and what's moved this week.",
  },
  {
    key: "request",
    route: "/dashboard",
    target: "dash-request",
    phase: "dashboard",
    title: "Request work",
    body: "Need something done? Submit a request here and it lands straight on our board.",
  },
  {
    key: "setup",
    route: "/dashboard",
    target: "dash-setup",
    phase: "dashboard",
    title: "Finish your setup",
    body: "If we still need details from you, pick up where you left off right here.",
  },
  {
    key: "checklist",
    route: "/dashboard",
    target: "dash-checklist",
    phase: "dashboard",
    title: "Getting started",
    body: "This checklist tracks the first few things to do — it ticks off as you go.",
  },
  // ── Phase B: Inside a project ───────────────────────────────────
  {
    key: "tab-boards",
    route: (id) => `/projects/${id}`,
    target: "proj-tab-boards",
    phase: "project",
    title: "Your board",
    body: "Every piece of work in progress on your project lives here.",
  },
  {
    key: "tab-clientDetails",
    route: (id) => `/projects/${id}`,
    target: "proj-tab-clientDetails",
    phase: "project",
    title: "Client details",
    body: "The business info we have on file for you — you can keep it current here.",
  },
  {
    key: "tab-forms",
    route: (id) => `/projects/${id}`,
    target: "proj-tab-forms",
    phase: "project",
    title: "Forms",
    body: "View or update the onboarding answers you gave us, anytime.",
  },
  {
    key: "tab-approvals",
    route: (id) => `/projects/${id}`,
    target: "proj-tab-approvals",
    phase: "project",
    title: "Approvals",
    body: "Review and sign off on work we send you for approval.",
  },
  {
    key: "tab-activity",
    route: (id) => `/projects/${id}`,
    target: "proj-tab-activity",
    phase: "project",
    title: "Activity",
    body: "A running log of everything happening on your project.",
  },
  {
    key: "new-request",
    route: (id) => `/projects/${id}`,
    target: "proj-new-request",
    phase: "project",
    title: "Request in context",
    body: "You can also raise a request from inside a project, right here.",
  },
  {
    key: "analytics",
    route: (id) => `/projects/${id}`,
    target: "proj-analytics",
    phase: "project",
    title: "Your results",
    body: "When your marketing data is connected, your results open from here.",
  },
  {
    key: "finish-setup",
    route: (id) => `/projects/${id}`,
    target: "proj-finish-setup",
    phase: "project",
    title: "Finish setup",
    body: "Any remaining setup steps stay here until they're done.",
  },
  // ── Phase C: My Plan ────────────────────────────────────────────
  {
    key: "plan-services",
    route: "/plan",
    target: "plan-services",
    phase: "plan",
    title: "Your plan",
    body: "Every service we're running for you is listed here.",
  },
  {
    key: "plan-billing",
    route: "/plan",
    target: "plan-billing",
    phase: "plan",
    title: "Billing status",
    body: "See what's active, paid, or pending payment at a glance.",
  },
  {
    key: "plan-add",
    route: "/plan",
    target: "plan-add-service",
    phase: "plan",
    title: "Add a service",
    body: "Want more? Add a service and we'll get the ball rolling.",
  },
  // ── End ─────────────────────────────────────────────────────────
  {
    key: "end",
    route: "/dashboard",
    target: null,
    phase: "end",
    title: "You're all set 🎉",
    body: "Replay this tour anytime from Help at the bottom of the sidebar.",
  },
];

export function buildClientTourSteps(
  primaryProjectId: string | null,
): ResolvedStep[] {
  return STEPS.filter(
    (s) => s.phase !== "project" || primaryProjectId != null,
  ).map((s) => ({
    key: s.key,
    route:
      typeof s.route === "function"
        ? primaryProjectId
          ? s.route(primaryProjectId)
          : null
        : s.route,
    target: s.target,
    title: s.title,
    body: s.body,
  }));
}
```

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add src/stores/use-client-tour.ts src/lib/tour/client-tour-steps.ts
git commit -m "feat(tour): client tour store + step catalog"
```

---

## Task 4: Spotlight renderer + provider

**Files:**
- Create: `src/components/tour/ClientTour.tsx`
- Create: `src/components/tour/ClientTourProvider.tsx`

- [ ] **Step 1: Write the renderer**

Create `src/components/tour/ClientTour.tsx`:

```tsx
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useClientTour } from "@/stores/use-client-tour";
import {
  buildClientTourSteps,
  type ResolvedStep,
} from "@/lib/tour/client-tour-steps";
import { markClientTourSeen } from "@/actions/client-tour";

const PAD = 8; // px padding of the highlight ring around the target
const POP_W = 320; // popover width (matches the w-[320px] class below)
const GAP = 12; // gap between target and popover

type Rect = { top: number; left: number; width: number; height: number };

/** Resolve a `data-tour` target, waiting for it to mount (route just changed,
 *  lazy content, etc.). Resolves null on timeout so the caller can auto-skip. */
function waitForElement(
  selector: string,
  timeout = 2500,
): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLElement>(selector);
    if (existing) return resolve(existing);
    let settled = false;
    const obs = new MutationObserver(() => {
      const el = document.querySelector<HTMLElement>(selector);
      if (el) {
        settled = true;
        obs.disconnect();
        resolve(el);
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    window.setTimeout(() => {
      if (!settled) {
        obs.disconnect();
        resolve(null);
      }
    }, timeout);
  });
}

export function ClientTour() {
  const { running, stepIndex, primaryProjectId, stop, setStep } =
    useClientTour();
  const router = useRouter();
  const pathname = usePathname();
  const [rect, setRect] = useState<Rect | null>(null);
  const [mounted, setMounted] = useState(false);
  const targetRef = useRef<HTMLElement | null>(null);

  useEffect(() => setMounted(true), []);

  const steps = buildClientTourSteps(primaryProjectId);
  const step: ResolvedStep | undefined = steps[stepIndex];

  const finish = useCallback(() => {
    stop();
    void markClientTourSeen();
  }, [stop]);

  const goNext = useCallback(() => {
    if (stepIndex >= steps.length - 1) finish();
    else setStep(stepIndex + 1);
  }, [stepIndex, steps.length, setStep, finish]);

  const goPrev = useCallback(() => {
    if (stepIndex > 0) setStep(stepIndex - 1);
  }, [stepIndex, setStep]);

  // Drive the active step: navigate if needed, then locate the target (or
  // auto-advance when it never appears, e.g. a role-gated tab).
  useEffect(() => {
    if (!running || !step) return;
    let cancelled = false;
    targetRef.current = null;
    setRect(null);

    // Always navigate first when the step lives on another route.
    if (step.route && step.route !== pathname) {
      router.push(step.route);
      return; // pathname change re-runs this effect
    }

    // No-target step → centered card, no DOM lookup.
    if (!step.target) return;

    void (async () => {
      const el = await waitForElement(`[data-tour="${step.target}"]`);
      if (cancelled) return;
      if (!el) {
        goNext(); // target absent → skip
        return;
      }
      targetRef.current = el;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      window.setTimeout(() => {
        if (cancelled || !targetRef.current) return;
        const r = targetRef.current.getBoundingClientRect();
        setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
      }, 220);
    })();

    return () => {
      cancelled = true;
    };
  }, [running, stepIndex, step, pathname, router, goNext]);

  // Keep the highlight aligned with the target on scroll/resize.
  useEffect(() => {
    if (!running || !rect) return;
    const update = () => {
      const el = targetRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [running, rect]);

  // Esc closes the tour.
  useEffect(() => {
    if (!running) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [running, finish]);

  if (!mounted || !running || !step) return null;

  // ── Popover placement ──
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let popTop: number;
  let popLeft: number;
  if (!step.target || !rect) {
    popTop = vh / 2 - 90;
    popLeft = vw / 2 - POP_W / 2;
  } else {
    const below = rect.top + rect.height + GAP;
    popTop = vh - below > 200 ? below : Math.max(GAP, rect.top - 220);
    popLeft = Math.min(Math.max(GAP, rect.left), vw - POP_W - GAP);
  }

  const isLast = stepIndex >= steps.length - 1;

  return createPortal(
    <div className="fixed inset-0 z-[200]" aria-live="polite">
      {/* Dim + highlight */}
      {step.target && rect ? (
        <div
          className="pointer-events-none fixed rounded-xl ring-2 ring-primary transition-all duration-200"
          style={{
            top: rect.top - PAD,
            left: rect.left - PAD,
            width: rect.width + PAD * 2,
            height: rect.height + PAD * 2,
            boxShadow: "0 0 0 9999px rgba(2, 6, 12, 0.62)",
          }}
        />
      ) : (
        <button
          aria-label="Close tour"
          className="fixed inset-0 cursor-default bg-[rgba(2,6,12,0.62)]"
          onClick={finish}
        />
      )}

      {/* Popover card */}
      <div
        role="dialog"
        aria-label={step.title}
        className="fixed w-[320px] rounded-2xl border border-border bg-card p-4 shadow-2xl"
        style={{ top: popTop, left: popLeft }}
      >
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-primary">
            Tour · {stepIndex + 1}/{steps.length}
          </span>
          <button
            onClick={finish}
            className="text-[12px] text-muted-foreground transition hover:text-foreground"
          >
            Skip
          </button>
        </div>
        <h3 className="mt-2 text-[15px] font-bold tracking-tight">
          {step.title}
        </h3>
        <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
          {step.body}
        </p>
        <div className="mt-4 flex items-center justify-between">
          <div className="flex items-center gap-1">
            {steps.map((s, i) => (
              <span
                key={s.key}
                className={
                  i === stepIndex
                    ? "h-1.5 w-4 rounded-full bg-primary"
                    : "h-1.5 w-1.5 rounded-full bg-foreground/20"
                }
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            {stepIndex > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8"
                onClick={goPrev}
              >
                Back
              </Button>
            )}
            <Button
              size="sm"
              className="h-8 bg-brand-gradient text-white"
              onClick={goNext}
            >
              {isLast ? "Done" : "Next"}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
```

- [ ] **Step 2: Write the provider**

Create `src/components/tour/ClientTourProvider.tsx`:

```tsx
"use client";

import { useEffect } from "react";
import { useClientTour } from "@/stores/use-client-tour";
import { getClientTourState } from "@/actions/client-tour";
import { ClientTour } from "./ClientTour";

/** Mounted once in the dashboard layout for CLIENT users. Survives client-side
 *  navigation (never unmounts), seeds the primary project, and auto-starts the
 *  tour for brand-new clients. Renders the spotlight renderer. */
export function ClientTourProvider() {
  const setPrimaryProject = useClientTour((s) => s.setPrimaryProject);
  const start = useClientTour((s) => s.start);

  useEffect(() => {
    let cancelled = false;
    void getClientTourState().then((s) => {
      if (cancelled) return;
      setPrimaryProject(s.primaryProjectId);
      if (s.shouldAutoStart) {
        // Settle delay so the dashboard has painted before the spotlight.
        window.setTimeout(() => {
          if (!cancelled) start();
        }, 900);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [setPrimaryProject, start]);

  return <ClientTour />;
}
```

- [ ] **Step 3: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors. (If lint flags the `<button>` overlay for content, the `aria-label` already covers it; address any unused-import warnings.)

- [ ] **Step 4: Commit**

```bash
git add src/components/tour/ClientTour.tsx src/components/tour/ClientTourProvider.tsx
git commit -m "feat(tour): route-aware spotlight renderer + provider"
```

---

## Task 5: Mount provider + sidebar replay button

**Files:**
- Create: `src/components/tour/TourHelpButton.tsx`
- Modify: `src/app/(dashboard)/layout.tsx`
- Modify: `src/components/shared/sidebar-footer.tsx`

- [ ] **Step 1: Write the replay button**

Create `src/components/tour/TourHelpButton.tsx`:

```tsx
"use client";

import { HelpCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useClientTour } from "@/stores/use-client-tour";

/** Always-available "replay the tour" entry for CLIENT users. */
export function TourHelpButton() {
  const start = useClientTour((s) => s.start);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Take the tour"
          onClick={() => start()}
        >
          <HelpCircle />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        Take the tour
      </TooltipContent>
    </Tooltip>
  );
}
```

- [ ] **Step 2: Mount the provider in the dashboard layout**

In `src/app/(dashboard)/layout.tsx`, add the import near the other component imports:

```tsx
import { ClientTourProvider } from "@/components/tour/ClientTourProvider";
```

Then render it inside the shell, right after `<NotificationInitializer />` (line 42), gated to CLIENT:

```tsx
        <NotificationInitializer />
        {currentUser?.role === "CLIENT" && <ClientTourProvider />}
```

- [ ] **Step 3: Add the button to the sidebar footer (CLIENT only)**

In `src/components/shared/sidebar-footer.tsx`, add the import:

```tsx
import { TourHelpButton } from "@/components/tour/TourHelpButton";
```

In the **collapsed** cluster (after `<ChatNotificationCenter />`, ~line 228):

```tsx
            <ChatNotificationCenter />
            {userRole === "CLIENT" && <TourHelpButton />}
```

In the **expanded** cluster (after `<ChatNotificationCenter />`, ~line 242):

```tsx
              <ChatNotificationCenter />
              {userRole === "CLIENT" && <TourHelpButton />}
```

(`userRole` is already derived at line 96.)

- [ ] **Step 4: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/components/tour/TourHelpButton.tsx "src/app/(dashboard)/layout.tsx" src/components/shared/sidebar-footer.tsx
git commit -m "feat(tour): mount provider + sidebar replay button"
```

---

## Task 6: Add `data-tour` target hooks

**Files:**
- Modify: `src/components/project/project-page-tabs.tsx`
- Modify: `src/components/plan/PlanView.tsx`
- Modify: `src/app/(dashboard)/dashboard/page.tsx`

- [ ] **Step 1: Tag the project tab buttons**

In `src/components/project/project-page-tabs.tsx`, the tab buttons are rendered by the `.map` at ~line 320. Add `data-tour` to the `<button>` using the tab id:

```tsx
              <button
                key={id}
                data-tour={`proj-tab-${id}`}
                onClick={() => setTab(id)}
```

This covers `proj-tab-boards`, `proj-tab-clientDetails`, `proj-tab-forms`, `proj-tab-approvals`, `proj-tab-activity` (and the others) in one edit.

- [ ] **Step 2: Tag the project header buttons**

Still in `project-page-tabs.tsx`:

- On the **Analytics** button (the element carrying `title="Analytics"`, ~line 231) add `data-tour="proj-analytics"`.
- On the **Finish setup** element (inside the `needsSetup && setup` block, ~line 258–269 — add to the outer clickable element) add `data-tour="proj-finish-setup"`.
- On the **New request** trigger (the element wrapping the `New request` label, ~line 289) add `data-tour="proj-new-request"`. If `New request` is rendered by a child component, wrap its usage:

```tsx
<span data-tour="proj-new-request">{/* existing New request trigger */}</span>
```

- [ ] **Step 3: Tag the Plan page**

In `src/components/plan/PlanView.tsx`:

- On the summary chips `<div>` (the `allVisible.length > 0 &&` block, ~line 62) add `data-tour="plan-billing"`:

```tsx
          <div data-tour="plan-billing" className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px]">
```

- On the project card `<div key={p.projectId}>` (~line 91) add `data-tour="plan-services"`:

```tsx
              <div
                key={p.projectId}
                data-tour="plan-services"
                className="overflow-hidden rounded-2xl border border-border/60 bg-card/50"
              >
```

- Wrap the `AddServiceDialog` (~line 106) so the trigger is targetable:

```tsx
                  <span data-tour="plan-add-service">
                    <AddServiceDialog projectId={p.projectId} existing={p.plan} />
                  </span>
```

- [ ] **Step 4: Tag the dashboard surfaces**

In `src/app/(dashboard)/dashboard/page.tsx`:

- Wrap the `ClientRequestLauncher` (~line 846–848) with a targetable span:

```tsx
        {isClient && clientReqProjects.length > 0 && (
          <span data-tour="dash-request">
            <ClientRequestLauncher projects={clientReqProjects} />
          </span>
        )}
```

- Wrap the onboarding-banner block so it's targetable as one unit. Replace the bare `{onboardingBanners.map(...)}` (starts ~line 852) by wrapping it:

```tsx
      {onboardingBanners.length > 0 && (
        <div data-tour="dash-setup" className="space-y-4 sm:space-y-5">
          {onboardingBanners.map((b) => (
            /* ...existing <Link> banner unchanged... */
          ))}
        </div>
      )}
```

- On the Snapshot `<section className="space-y-3">` (~line 898) add `data-tour="dash-snapshot"`:

```tsx
      <section data-tour="dash-snapshot" className="space-y-3">
```

(The `dash-checklist` target is added in Task 7 on the checklist card itself.)

- [ ] **Step 5: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/components/project/project-page-tabs.tsx src/components/plan/PlanView.tsx "src/app/(dashboard)/dashboard/page.tsx"
git commit -m "feat(tour): add data-tour target hooks across surfaces"
```

---

## Task 7: Getting-started checklist card

**Files:**
- Create: `src/components/dashboard/ClientGettingStartedCard.tsx`
- Modify: `src/app/(dashboard)/dashboard/page.tsx`

- [ ] **Step 1: Write the card**

Create `src/components/dashboard/ClientGettingStartedCard.tsx`:

```tsx
"use client";

import { useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Circle,
  ChevronDown,
  Compass,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useClientTour } from "@/stores/use-client-tour";
import type { ClientChecklist } from "@/actions/client-tour";

interface Props {
  checklist: ClientChecklist;
  primaryProjectId: string | null;
  tourSeen: boolean;
}

interface Row {
  key: string;
  label: string;
  done: boolean;
  href: string | null;
  show: boolean;
}

export function ClientGettingStartedCard({
  checklist,
  primaryProjectId,
  tourSeen,
}: Props) {
  const start = useClientTour((s) => s.start);
  const [collapsed, setCollapsed] = useState(false);

  const projHref = primaryProjectId ? `/projects/${primaryProjectId}` : null;

  const rows: Row[] = [
    {
      key: "setup",
      label: "Finish your account setup",
      done: checklist.setupComplete,
      href: projHref ? `${projHref}/onboarding` : null,
      show: !checklist.setupComplete,
    },
    {
      key: "board",
      label: "See your project board",
      done: checklist.boardSeen,
      href: projHref,
      show: true,
    },
    {
      key: "request",
      label: "Submit your first request",
      done: checklist.requestSubmitted,
      href: projHref,
      show: true,
    },
    {
      key: "approvals",
      label: "Review your approvals",
      done: false,
      href: projHref,
      show: checklist.hasApprovals,
    },
    {
      key: "plan",
      label: "Check your plan",
      done: false,
      href: "/plan",
      show: true,
    },
  ];

  const visible = rows.filter((r) => r.show);
  const allDone = visible.every((r) => r.done);

  // Durable card auto-hides once everything's done AND the tour's been seen —
  // re-openable via the sidebar Help button (which start()s the tour).
  if (allDone && tourSeen) return null;

  const doneCount = visible.filter((r) => r.done).length;

  return (
    <div
      data-tour="dash-checklist"
      className="relative overflow-hidden rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/[0.06] via-card to-card p-4 sm:p-5"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -top-14 -right-12 h-36 w-36 rounded-full bg-primary/10 blur-3xl"
      />
      <div className="relative flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
            <Compass className="h-[18px] w-[18px]" />
          </div>
          <div>
            <p className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-primary">
              <Sparkles className="h-3 w-3" />
              Getting started
            </p>
            <h2 className="mt-0.5 text-[16px] font-bold tracking-tight">
              {doneCount}/{visible.length} done
            </h2>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => start()}
            className="rounded-lg bg-brand-gradient px-3 py-1.5 text-[12.5px] font-semibold text-white"
          >
            Take the tour
          </button>
          <button
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? "Expand" : "Collapse"}
            className="rounded-md p-1.5 text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
          >
            <ChevronDown
              className={cn("h-4 w-4 transition", collapsed && "-rotate-90")}
            />
          </button>
        </div>
      </div>

      {!collapsed && (
        <ul className="relative mt-4 space-y-1.5">
          {visible.map((r) => {
            const inner = (
              <span className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition hover:bg-muted/50">
                {r.done ? (
                  <CheckCircle2 className="h-[18px] w-[18px] shrink-0 text-emerald-500" />
                ) : (
                  <Circle className="h-[18px] w-[18px] shrink-0 text-muted-foreground/40" />
                )}
                <span
                  className={cn(
                    "text-[13.5px]",
                    r.done
                      ? "text-muted-foreground line-through"
                      : "font-medium text-foreground",
                  )}
                >
                  {r.label}
                </span>
              </span>
            );
            return (
              <li key={r.key}>
                {r.href ? (
                  <Link href={r.href} className="block">
                    {inner}
                  </Link>
                ) : (
                  inner
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Mount it on the dashboard**

In `src/app/(dashboard)/dashboard/page.tsx`:

Add imports near the top with the other action imports:

```tsx
import { getClientChecklist, getClientTourState } from "@/actions/client-tour";
import { ClientGettingStartedCard } from "@/components/dashboard/ClientGettingStartedCard";
```

Where the other CLIENT data is loaded (next to `onboardingBanners` / `clientReqProjects`, ~line 830), add:

```tsx
  const tourChecklist = isClient ? await getClientChecklist() : null;
  const tourState = isClient ? await getClientTourState() : null;
```

Render the card right after the `dash-setup` banner block and before the Snapshot section (~line 894):

```tsx
      {isClient && tourChecklist && (
        <ClientGettingStartedCard
          checklist={tourChecklist}
          primaryProjectId={tourState?.primaryProjectId ?? null}
          tourSeen={tourState?.seenAt != null}
        />
      )}
```

- [ ] **Step 3: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add src/components/dashboard/ClientGettingStartedCard.tsx "src/app/(dashboard)/dashboard/page.tsx"
git commit -m "feat(tour): getting-started checklist card on client home"
```

---

## Task 8: Full verification pass

**Files:** none (verification only)

- [ ] **Step 1: Run the whole test suite**

Run: `npx jest`
Expected: all tests pass (including the new `client-tour.test.ts`).

- [ ] **Step 2: Typecheck + lint clean**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 3: Manual browser walkthrough (user runs `npm run dev`)**

> Per project convention, do NOT auto-start the dev server — ask the user to run `npm run dev` and verify in the browser. Verify in **both light and dark**:
>
> 1. **New client** (a CLIENT whose projects have zero task cards, `clientTourSeenAt` null): on `/dashboard` the tour auto-starts after ~1s. Step through all three phases — it navigates into the primary project and to `/plan`. Confirm role-gated/absent targets (e.g. GHL, or Analytics when unlinked) auto-skip with no dead step. Finishing returns to the dashboard end-card; reload → it does **not** auto-pop again.
> 2. **Replay**: click the **Help (?)** button at the bottom of the sidebar → the tour restarts regardless of the seen flag.
> 3. **Checklist card**: items show ✓ as their conditions are met; the card collapses/expands; it disappears once every shown item is done **and** the tour's been seen; the sidebar Help button still relaunches the tour.
> 4. **Zero-project client**: dashboard phase only, no crash, no project/plan steps.
> 5. **Non-client** (ADMIN/MEMBER/MANAGER): no tour provider, no Help button, no checklist card.
> 6. **Scoping**: the primary project only ever resolves within the caller's own `clientUsers` links.

- [ ] **Step 4: Final commit (if any verification fixes were made)**

```bash
git add -A
git commit -m "fix(tour): verification pass adjustments"
```

---

## Self-Review notes

- **Spec coverage:** data model (Task 1) ✓, server actions incl. heuristic + seen-flag + checklist (Task 2) ✓, route-aware engine (Tasks 3–4) ✓, three-phase catalog (Task 3) ✓, replay entry (Task 5) ✓, target hooks across dashboard/sidebar/project/plan (Tasks 5–6) ✓, checklist card (Task 7) ✓, scoping/guards (Task 2 gates) ✓, light+dark verification (Task 8) ✓.
- **Type consistency:** `ClientTourState` / `ClientChecklist` / `ResolvedStep` / `TourStepDef` names are used identically across producer (actions, catalog) and consumers (provider, renderer, card). Store API (`start/stop/setStep/setPrimaryProject`) matches all call sites.
- **No placeholders:** every code step ships complete code; the only "existing unchanged" reference is the project-tabs header buttons, where exact attribute placement is specified by anchor.
- **Out of scope (unchanged from spec):** deep per-tab in-project spotlight that switches tabs, i18n, completion analytics, team tours.
```
