# Per-service provisioning on section completion

## Context

Auto-provisioning (boards + Drive template) currently fires only when the client
clicks **Finish setup** at the very end of the onboarding wizard — the only step
with a completion trigger (`completeOnboarding` → `enqueueProvisioning`). So a
client who finishes the SEO section but stalls on Brand blocks the SEO boards
from being created. This adds a **per-service** trigger: the moment every step
in a service's section is addressed, that service provisions on its own.

## Confirmed decisions (from brainstorming)

- **Trigger = section fully addressed.** A service provisions when every step in
  its wizard section is terminal — **COMPLETED or SKIPPED**. Skips don't block
  it (the boards/Drive are package-based and never read form answers). (Q1 = A)
- Server-side detection in `setStepStatus` (the shared path for `completeStep` +
  `skipStep`). No UI change.
- The final **Finish setup** still runs a full sweep for any stragglers.

## Architecture

```
completeStep / skipStep
        └─► setStepStatus(step → COMPLETED|SKIPPED)
                ├─ (existing) upsert status + recompute progress
                └─ resolve step groups → find this step's group
                     └─ if it's a SERVICE group AND all its steps are terminal:
                            enqueueProvisioning(projectId, { codes: [thatCode] })

completeOnboarding (unchanged)
        └─► enqueueProvisioning(projectId)   // no codes → full sweep
```

`provisionProject` gains a `codes` filter so a section trigger provisions **only**
that service, never one whose section the client hasn't reached.

## Components

### 1. `provisionProject` — code filter (`src/lib/provisioning/provision.ts`)
```ts
provisionProject(projectId: string, opts?: { codes?: ServiceCode[] }): Promise<ProvisionSummary>
```
When `opts.codes` is present, the `provisionedAt IS NULL` service query is
additionally filtered to `code IN codes`. Everything else (config lookup, board
union + name-dedup, Drive copy, `provisionedAt` stamping) is unchanged and still
idempotent. Omitting `opts` preserves today's "all not-yet-provisioned" behavior.

### 2. Queue job carries codes (`src/lib/provisioning/{queue,worker}.ts`)
- `ProvisioningJob = { projectId: string; codes?: string[] }`.
- `enqueueProvisioning(projectId: string, codes?: ServiceCode[]): Promise<void>` —
  passes `codes` into the job; the inline (Redis-down) fallback calls
  `provisionProject(projectId, { codes })`.
- Worker calls `provisionProject(job.data.projectId, { codes: job.data.codes as ServiceCode[] | undefined })`.
- The job dedup key includes the codes so a per-service enqueue and a later full
  sweep aren't collapsed into one job (e.g. `provision:${projectId}:${codes?.join(",") ?? "all"}`).

### 3. Section-complete detection (`src/actions/onboarding.ts`, `setStepStatus`)
After the status upsert + progress recompute, when the new status is terminal:
1. `const selections = await loadServices(projectId)` (already used elsewhere).
2. `const groups = resolveStepGroups(selections)`; find the group whose steps
   include `stepKey`.
3. If the group's `key` is a `ServiceCode` (not `"common"`):
   - read the terminal status of every step in that group from
     `OnboardingStepState`,
   - if **all** are COMPLETED or SKIPPED → `void enqueueProvisioning(projectId, [group.key as ServiceCode])`.
4. Fire-and-forget; never block or throw into the client's save path.

`resolveStepGroups` + `enqueueProvisioning` are imported into `onboarding.ts`
(the latter already is).

## Idempotency & error handling

- **Provision once per service:** the `provisionedAt` guard means a service is
  provisioned by whichever fires first — its section trigger or the final sweep —
  and skipped thereafter.
- **Back-editing** a completed section doesn't re-provision (status stays
  terminal; `provisionedAt` set).
- **Fully-skipped section** still provisions (decision A).
- Detection is best-effort: any error in the group check is swallowed
  (`.catch`) so onboarding saves never fail because of provisioning.

## Testing

- **`provisionProject` codes filter** (unit, mocked prisma): with `{ codes: ["SEO"] }`
  only the SEO service is queried/stamped; a WEB service with `provisionedAt=null`
  is untouched.
- **Section detection** (unit, mocked prisma + `enqueueProvisioning`):
  - completing the **last** SEO step when the others are terminal → enqueues
    `["SEO"]`;
  - completing a non-final SEO step (others still pending) → no enqueue;
  - completing a **General** (common) step → no enqueue;
  - a section whose steps are all SKIPPED → enqueues.
- Existing provisioning + onboarding tests stay green.

## Critical files

- `src/lib/provisioning/provision.ts` — `codes` filter
- `src/lib/provisioning/queue.ts` + `worker.ts` — `ProvisioningJob.codes`, `enqueueProvisioning(projectId, codes?)`
- `src/actions/onboarding.ts` — section-complete detection in `setStepStatus`

## Reused existing code (do not rebuild)

- `resolveStepGroups` / `loadServices` — already in `onboarding.ts`
- `enqueueProvisioning` / `provisionProject` — from the provisioning feature
- `provisionedAt` guard + board-name dedup — unchanged

## Out of scope

Team-panel provisioning trigger (separate, deferred earlier); un-provisioning on
service removal; provisioning before the section is addressed; any UI change to
the wizard (the trigger is entirely server-side).
