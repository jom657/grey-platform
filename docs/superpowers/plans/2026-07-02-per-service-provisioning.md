# Per-Service Provisioning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Provision a service's boards + Drive template the moment every step in its onboarding section is addressed (completed or skipped), instead of waiting for the whole wizard's "Finish setup".

**Architecture:** A pure helper decides, from the just-addressed step + the terminal-status of steps, which service's section is now fully done. `setStepStatus` calls it and enqueues a per-service provisioning job. `provisionProject` gains an optional `codes` filter so only that service provisions. The final `completeOnboarding` sweep (no filter) is unchanged.

**Tech Stack:** Next.js 16 server actions, Prisma, BullMQ, Jest.

## Global Constraints

- Provisioning must never block or throw into the client's onboarding save path (fire-and-forget, `.catch`).
- `onboarding.ts` is `"use server"` — every export is a callable server action. Do **not** export internal helpers from it; put pure/testable logic in a non-`"use server"` module.
- Idempotency is preserved by the existing `ProjectService.provisionedAt` guard + board-name dedup — do not weaken them.
- Verify: `npx tsc --noEmit`, `npm run lint`, `npx jest <path>`.
- Never push without approval; commit trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>` when pairing.

---

## Task 1: `provisionProject` codes filter

**Files:**
- Modify: `src/lib/provisioning/provision.ts`
- Test: `src/lib/provisioning/__tests__/provision.test.ts` (append)

**Interfaces:**
- Produces: `provisionProject(projectId: string, opts?: { codes?: ServiceCode[] }): Promise<ProvisionSummary>` — when `opts.codes` is set, only services with `code IN codes` (and `provisionedAt IS NULL`) are processed.

- [ ] **Step 1: Append the failing test** to `src/lib/provisioning/__tests__/provision.test.ts`:

```ts
it("with codes filter, only queries the given services", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: null });
  m.projectService.findMany.mockResolvedValue([]); // return value irrelevant; we assert the WHERE
  await provisionProject("p1", { codes: ["SEO"] as never });
  expect(m.projectService.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { projectId: "p1", provisionedAt: null, code: { in: ["SEO"] } },
    }),
  );
});
```

- [ ] **Step 2: Run — Expected: FAIL** (no `code` in the where). Run: `npx jest src/lib/provisioning/__tests__/provision.test.ts`

- [ ] **Step 3: Add the filter.** In `provision.ts`, change the signature + the service query:

```ts
import type { ServiceCode } from "@prisma/client";
// …
export async function provisionProject(
  projectId: string,
  opts?: { codes?: ServiceCode[] },
): Promise<ProvisionSummary> {
```
And the `projectService.findMany` where clause:
```ts
  const services = await prisma.projectService.findMany({
    where: {
      projectId,
      provisionedAt: null,
      ...(opts?.codes && opts.codes.length > 0 ? { code: { in: opts.codes } } : {}),
    },
    select: { id: true, code: true, packageKey: true },
  });
```

- [ ] **Step 4: Run — Expected: PASS** (all provision tests green). Run: `npx jest src/lib/provisioning/__tests__/provision.test.ts`

- [ ] **Step 5: Commit**

```bash
git add src/lib/provisioning/provision.ts src/lib/provisioning/__tests__/provision.test.ts
git commit -m "feat(provisioning): optional codes filter on provisionProject"
```

---

## Task 2: Queue/worker/enqueue carry codes

**Files:**
- Modify: `src/lib/provisioning/queue.ts`
- Modify: `src/lib/provisioning/worker.ts`

**Interfaces:**
- Consumes: `provisionProject(projectId, { codes })` (Task 1).
- Produces: `ProvisioningJob = { projectId: string; codes?: string[] }`; `enqueueProvisioning(projectId: string, codes?: ServiceCode[]): Promise<void>`.

- [ ] **Step 1: Edit `queue.ts`** — carry `codes` through the job + inline fallback, and vary the dedup key so a per-service job and a full sweep aren't collapsed:

```ts
import { Queue } from "bullmq";
import type { ServiceCode } from "@prisma/client";
import { getRedisConnection } from "@/lib/agents/queue";
import { provisionProject } from "./provision";

export type ProvisioningJob = { projectId: string; codes?: string[] };

export const provisioningQueue = new Queue<ProvisioningJob>("provisioning", {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 2, backoff: { type: "exponential", delay: 5000 } },
});

export async function enqueueProvisioning(
  projectId: string,
  codes?: ServiceCode[],
): Promise<void> {
  const jobId = `provision:${projectId}:${codes && codes.length ? [...codes].sort().join(",") : "all"}`;
  try {
    await provisioningQueue.add("provision", { projectId, codes }, { jobId });
  } catch {
    void provisionProject(projectId, { codes }).catch((err) =>
      console.error("[provisioning] inline fallback failed:", projectId, (err as Error).message),
    );
  }
}
```

- [ ] **Step 2: Edit `worker.ts`** — pass `codes` into `provisionProject`:

```ts
import { Worker } from "bullmq";
import type { ServiceCode } from "@prisma/client";
import { getRedisConnection } from "@/lib/agents/queue";
import { provisionProject } from "./provision";
import type { ProvisioningJob } from "./queue";

export function startProvisioningWorker() {
  const worker = new Worker<ProvisioningJob>(
    "provisioning",
    async (job) => {
      const codes = job.data.codes as ServiceCode[] | undefined;
      const summary = await provisionProject(job.data.projectId, { codes });
      console.log("[provisioning] done", job.data.projectId, codes ?? "all", JSON.stringify(summary));
    },
    { connection: getRedisConnection(), concurrency: 2 },
  );
  worker.on("failed", (job, err) =>
    console.error("[provisioning] job failed:", job?.data?.projectId ?? "?", err.message),
  );
  return worker;
}
```

- [ ] **Step 3: Verify** — Run: `npx tsc --noEmit` (Expected: clean) and `npx eslint src/lib/provisioning/queue.ts src/lib/provisioning/worker.ts` (Expected: clean).

- [ ] **Step 4: Commit**

```bash
git add src/lib/provisioning/queue.ts src/lib/provisioning/worker.ts
git commit -m "feat(provisioning): thread service codes through queue + worker"
```

---

## Task 3: Pure section-complete decision helper

**Files:**
- Create: `src/lib/provisioning/section-complete.ts`
- Test: `src/lib/provisioning/__tests__/section-complete.test.ts` (new)

**Interfaces:**
- Consumes: `resolveStepGroups`, `type ServiceSelection` (`@/lib/onboarding/catalog`).
- Produces: `sectionServiceToProvision(stepKey: string, services: ServiceSelection[], isTerminal: (key: string) => boolean): ServiceCode | null` — the ServiceCode whose section is now fully addressed, or null (never returns for a "common"/General step).

- [ ] **Step 1: Write the failing test.**

```ts
// src/lib/provisioning/__tests__/section-complete.test.ts
import { sectionServiceToProvision } from "@/lib/provisioning/section-complete";
import { resolveStepGroups } from "@/lib/onboarding/catalog";

// Resolve a real SEO section so we use genuine step keys.
const services = [{ code: "SEO" as const, packageKey: "omni-presence" }];
const seoGroup = resolveStepGroups(services).find((g) => g.key === "SEO")!;
const seoKeys = seoGroup.steps.map((s) => s.key);
const commonGroup = resolveStepGroups(services).find((g) => g.key === "common")!;

it("returns the code when every step in the section is terminal", () => {
  const terminal = new Set(seoKeys);
  const last = seoKeys[seoKeys.length - 1];
  expect(sectionServiceToProvision(last, services, (k) => terminal.has(k))).toBe("SEO");
});

it("returns null when a step in the section is still pending", () => {
  const terminal = new Set(seoKeys.slice(0, -1)); // last one not terminal
  const last = seoKeys[seoKeys.length - 1];
  expect(sectionServiceToProvision(last, services, (k) => terminal.has(k))).toBeNull();
});

it("returns null for a General (common) step even if terminal", () => {
  const commonKey = commonGroup.steps[0].key;
  expect(sectionServiceToProvision(commonKey, services, () => true)).toBeNull();
});

it("returns the code when the whole section was skipped (all terminal)", () => {
  const terminal = new Set(seoKeys); // skipped counts as terminal via isTerminal
  expect(sectionServiceToProvision(seoKeys[0], services, (k) => terminal.has(k))).toBe("SEO");
});
```

- [ ] **Step 2: Run — Expected: FAIL** (module not found). Run: `npx jest src/lib/provisioning/__tests__/section-complete.test.ts`

- [ ] **Step 3: Implement `src/lib/provisioning/section-complete.ts`.**

```ts
import type { ServiceCode } from "@prisma/client";
import { resolveStepGroups, type ServiceSelection } from "@/lib/onboarding/catalog";

/**
 * Decide whether addressing `stepKey` has just completed a *service* section.
 * A section is complete when every step in it is terminal (the caller's
 * `isTerminal` returns true — COMPLETED or SKIPPED). Returns the ServiceCode to
 * provision, or null (the "General"/common group never provisions). Pure — no
 * DB, no side effects.
 */
export function sectionServiceToProvision(
  stepKey: string,
  services: ServiceSelection[],
  isTerminal: (key: string) => boolean,
): ServiceCode | null {
  const groups = resolveStepGroups(services);
  const group = groups.find((g) => g.steps.some((s) => s.key === stepKey));
  if (!group || group.key === "common") return null;
  const allTerminal = group.steps.every((s) => isTerminal(s.key));
  return allTerminal ? (group.key as ServiceCode) : null;
}
```

- [ ] **Step 4: Run — Expected: PASS.** Run: `npx jest src/lib/provisioning/__tests__/section-complete.test.ts`

- [ ] **Step 5: Commit**

```bash
git add src/lib/provisioning/section-complete.ts src/lib/provisioning/__tests__/section-complete.test.ts
git commit -m "feat(provisioning): pure section-complete decision helper"
```

---

## Task 4: Wire the trigger into `setStepStatus`

**Files:**
- Modify: `src/actions/onboarding.ts` (`setStepStatus`, ~line 396-429)
- Modify: `CLAUDE.md` + `docs/client-onboarding.md` (one line each)

**Interfaces:**
- Consumes: `sectionServiceToProvision` (Task 3), `enqueueProvisioning` (Task 2, already imported), `OnboardingStepStatus`.

- [ ] **Step 1: Add the import** near the other imports in `onboarding.ts`:

```ts
import { sectionServiceToProvision } from "@/lib/provisioning/section-complete";
```
(`enqueueProvisioning` is already imported for `completeOnboarding`.)

- [ ] **Step 2: Add the trigger** inside `setStepStatus`, immediately after `const progressPct = await recomputeProgress(onboardingId, totalSteps);` and before `revalidatePath`:

```ts
  // If this made a *service* section fully addressed (all steps completed or
  // skipped), provision that service now — no need to wait for Finish setup.
  // Fire-and-forget; provisioning never blocks or fails the client's save.
  if (status === OnboardingStepStatus.COMPLETED || status === OnboardingStepStatus.SKIPPED) {
    try {
      const states = await prisma.onboardingStepState.findMany({
        where: { onboardingId },
        select: { stepKey: true, status: true },
      });
      const terminal = new Set(
        states
          .filter(
            (s) =>
              s.status === OnboardingStepStatus.COMPLETED ||
              s.status === OnboardingStepStatus.SKIPPED,
          )
          .map((s) => s.stepKey),
      );
      const code = sectionServiceToProvision(stepKey, services, (k) => terminal.has(k));
      if (code) void enqueueProvisioning(projectId, [code]);
    } catch (err) {
      console.error("[provisioning] section-complete check failed:", (err as Error).message);
    }
  }
```

- [ ] **Step 3: Verify** — Run: `npx tsc --noEmit` (Expected: clean) and `npx eslint src/actions/onboarding.ts` (Expected: clean).

- [ ] **Step 4: Doc note.** In `CLAUDE.md` (Onboarding auto-provisioning section) and `docs/client-onboarding.md` (auto-provisioning note), add one sentence: provisioning now also fires per-service when a service's onboarding section is fully addressed (completed or skipped) via `sectionServiceToProvision` in `setStepStatus`; `completeOnboarding` remains the final sweep.

- [ ] **Step 5: Full sweep.** Run: `npx tsc --noEmit && npx jest src/lib/provisioning src/actions/__tests__ 2>&1 | tail -6`
Expected: clean + green.

- [ ] **Step 6: Commit**

```bash
git add src/actions/onboarding.ts CLAUDE.md docs/client-onboarding.md
git commit -m "feat(provisioning): provision a service when its onboarding section completes"
```

---

## Self-review notes

- **Spec coverage:** codes filter (T1) ✓ · queue/worker codes (T2) ✓ · pure detection helper (T3) ✓ · `setStepStatus` trigger + final-sweep-unchanged (T4) ✓ · docs (T4) ✓.
- **Type consistency:** `provisionProject(projectId, { codes? })`, `enqueueProvisioning(projectId, codes?)`, `ProvisioningJob { projectId, codes? }`, `sectionServiceToProvision(stepKey, services, isTerminal) → ServiceCode | null` — consistent across tasks.
- **No `"use server"` export leak:** the pure helper lives in `src/lib/provisioning/section-complete.ts`, not in `onboarding.ts`.
- **Non-blocking:** the trigger is wrapped in try/catch and `void enqueueProvisioning(...)`; a failure logs and never breaks the save.
- **Idempotency:** unchanged — `provisionedAt` guard + name-dedup mean the section trigger and the final sweep can't double-provision.
