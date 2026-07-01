# Auto-provision boards + Drive template on onboarding completion

## Context

When a client finishes the in-app onboarding wizard (`completeOnboarding`), the team currently has to manually spin up the project's boards and copy the right Drive template into the client's folder. Every service **package** has a known set of boards and a Drive template directory. This feature makes that automatic: on completion, MagnetOS reads a per-package mapping and (1) creates the boards from project templates and (2) recursively copies the package's Drive template folder into the project's Drive folder.

Discord notification is explicitly **out of scope** — the user wires that in n8n themselves.

## Confirmed decisions (from brainstorming)

- **Mapping shape:** per package, an **ordered list of project templates** — each becomes its own board (subproject). (Q1 = A)
- **Trigger:** **fully automatic** the moment the client finishes onboarding. (Q2 = A)
- **Orchestration:** **MagnetOS-native** (Approach 1). Template apply + recursive Drive copy both run in MagnetOS; no n8n involvement. (Discord dropped.)
- **Idempotency:** per-service `provisionedAt` timestamp — re-completing onboarding only provisions services not yet provisioned (handles "add a service later").
- **Settings location:** a new **"Service Setup"** tab on `/templates` (admin/manager only).

## Architecture

```
client clicks "Finish setup"
        │
   completeOnboarding()  ──(existing: flip status, notify team)
        │
        └─► enqueue provisionProject(projectId)   [BullMQ; inline fallback if no Redis]
                    │
              provisioning worker
                    ├─ load project services WHERE provisionedAt IS NULL
                    ├─ for each: load ServicePackageConfig(code, packageKey)
                    ├─ create boards (union templateIds, dedup by board name)
                    ├─ copy Drive template tree → project Drive folder
                    └─ stamp ProjectService.provisionedAt = now()
```

Runs in the background so the client's "Finish" request returns immediately; Drive copies can be slow.

## Components

### 1. Data model (`prisma/schema.prisma` + migration)

**New model — the team-editable mapping:**
```prisma
model ServicePackageConfig {
  id                    String      @id @default(cuid())
  code                  ServiceCode
  packageKey            String
  // Ordered project templates; each becomes one board (subproject) on the project.
  templateIds           String[]    @default([])
  // Source Drive folder (a directory with folders/subfolders) copied into the
  // project's Drive folder. Null = no Drive copy for this package.
  driveTemplateFolderId String?
  createdAt             DateTime    @default(now())
  updatedAt             DateTime    @updatedAt

  @@unique([code, packageKey])
}
```

**Existing model — add the idempotency stamp:**
```prisma
model ProjectService {
  // …existing fields…
  // When set, this service's package boards + Drive template have been
  // provisioned. Null = pending. Guards against re-provisioning on re-completion
  // and lets a newly-added service provision independently.
  provisionedAt DateTime?
}
```

Migrate against the `mm_shadow` shadow DB (`prisma migrate dev`). `String[]` maps to Postgres `text[]`.

### 2. Settings — "Service Setup" tab on `/templates`

- Admin/manager only (reuse `requireAdminOrManager` / the existing templates-page gate).
- Lists **every** package from `SERVICE_PACKAGES` (the catalog is the source of truth), grouped by service, showing the package label + price for context.
- Per package: an **ordered multi-select of project templates** (from `ProjectTemplate`) + a **Drive template folder URL** input (parsed to a folder id, validated via the existing `validateFolderId`).
- Server actions in `src/actions/service-config.ts`: `listServicePackageConfigs()`, `upsertServicePackageConfig({ code, packageKey, templateIds, driveTemplateFolderId })`. Upsert on `(code, packageKey)`.
- Components: `TemplatesTabs` gains a tab; `ServiceSetupPanel` (list) + `ServicePackageConfigRow` (per-package editor).

### 3. Trigger + orchestration

- **Hook:** at the end of `completeOnboarding` (`src/actions/onboarding.ts`), after the status flip + team notification, enqueue `provisionProject(projectId)` and return. Never block or fail the client's completion on provisioning.
- **Queue + worker:** `src/lib/provisioning/queue.ts` + a worker booted in `instrumentation.ts` alongside the existing BullMQ workers. If Redis is unavailable, run `provisionProject` inline (`void`) — same fallback pattern the app already uses for ingestion/webhooks.
- **Core:** `src/lib/provisioning/provision.ts` → `provisionProject(projectId)`:
  1. Load `ProjectService[] where projectId, provisionedAt = null`.
  2. Load matching `ServicePackageConfig` rows by `(code, packageKey)`.
  3. **Boards:** union all `templateIds` across those packages, dedup. For each template, resolve its name; **skip** if the project already has a subproject with that name (cross-run dedup); else `createSubproject({ projectId, name: template.name, templateId })`.
  4. **Drive:** for each package with a `driveTemplateFolderId`, `copyDriveFolderTree(sourceId, project.googleDriveFolderId)`. Skip with a log if the project has no Drive folder.
  5. Stamp `provisionedAt = now()` on each service whose boards step succeeded.
- Returns a summary `{ boardsCreated, drivesCopied, skipped, errors }` for logging.

### 4. Drive recursive copy (`src/lib/google-drive.ts`)

New `copyDriveFolderTree(sourceFolderId, destParentId, opts?)`:
- Creates a folder under `destParentId` named after the source folder (via `drive.files.get` on source for its name), then:
- Lists the source folder's children (`listFilesInFolder` / `files.list`), and for each:
  - **file** → `drive.files.copy({ fileId, requestBody: { parents: [newFolderId] } })`,
  - **folder** → recurse.
- Returns the new folder id. Bounded recursion depth + child count guard so a pathological template can't run away.

## Data flow

`completeOnboarding` → enqueue → worker → `provisionProject` → (`createSubproject` ×N) + (`copyDriveFolderTree` ×M) → stamp `provisionedAt`. Settings flow: `/templates` Service Setup tab → `upsertServicePackageConfig` → `ServicePackageConfig` rows read by the worker.

## Idempotency & error handling

- **Per-service guard:** only services with `provisionedAt = null` are touched; a re-completion (e.g. after adding a service) provisions just the new one.
- **Board dedup:** within a run by templateId; across runs by existing subproject name.
- **Independence:** each package is provisioned independently; a failure (missing template, Drive error) logs and does not block other packages.
- **Retry safety:** `provisionedAt` is stamped only after the boards step succeeds, so a failed/partial run re-runs cleanly on the next completion or a manual re-trigger. Boards are name-deduped so retries never double-create.
- **No Drive folder:** skip the Drive copy (log); boards still created.

## Testing

- **Unit:** `provisionProject` with mocked prisma + drive/subproject helpers — verifies null-`provisionedAt` selection, template union+dedup, name-based skip, per-package independence, `provisionedAt` stamping. Config parsing (URL → folder id).
- **Unit:** `copyDriveFolderTree` with a mocked Drive client — file copy vs folder recurse, depth/child guards.
- **Manual:** configure a package's templates + Drive folder on `/templates` → complete onboarding as a client → boards appear, Drive tree copied into the project folder, `provisionedAt` set; re-complete → no duplicates; add a second service → only it provisions. Verify in light + dark for the settings UI.

## Critical files

- `prisma/schema.prisma` + migration — `ServicePackageConfig`, `ProjectService.provisionedAt`
- `src/actions/service-config.ts` *(new)* — settings CRUD
- `src/components/templates/TemplatesTabs.tsx` + `ServiceSetupPanel` / `ServicePackageConfigRow` *(new)* — settings UI
- `src/lib/provisioning/{provision,queue}.ts` *(new)* + `instrumentation.ts` — orchestration + worker
- `src/lib/google-drive.ts` — `copyDriveFolderTree`
- `src/actions/onboarding.ts` — enqueue hook in `completeOnboarding`

## Reused existing code (do not rebuild)

- `createSubproject` / `applyTemplateToSubproject` — `src/lib/subprojects/create.ts`
- `SERVICE_PACKAGES` / `resolvePackageLabel` — `src/lib/onboarding/catalog.ts`
- `validateFolderId` / `listFilesInFolder` / Drive OAuth client — `src/lib/google-drive.ts`
- BullMQ queue + worker boot pattern + Redis-down inline fallback — existing workers in `src/lib/agents/` + `instrumentation.ts`
- `requireAdminOrManager` — role guards

## Out of scope (v1)

Discord (user owns in n8n); the manual monthly "Tayaab" board; authoring the templates themselves; **removing** boards / Drive when a service is canceled; per-package board ordering beyond the templateIds array order; retry UI (a failed provision re-runs on next completion or manual re-trigger only).
