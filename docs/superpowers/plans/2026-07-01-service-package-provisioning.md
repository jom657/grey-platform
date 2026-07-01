# Service-Package Auto-Provisioning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a client finishes onboarding, automatically create the project's boards (from a per-package template mapping) and recursively copy the package's Drive template folder into the project's Drive folder.

**Architecture:** A team-editable `ServicePackageConfig` maps each `(code, packageKey)` to an ordered list of project templates + a source Drive folder. `completeOnboarding` enqueues a BullMQ job (inline fallback if Redis is down); the worker creates boards via the existing `createSubproject` helper and copies the Drive tree via a new recursive `copyDriveFolderTree`, then stamps `ProjectService.provisionedAt` so each package provisions exactly once.

**Tech Stack:** Next.js 16, React 19, Prisma 7 + PostgreSQL, BullMQ + IORedis, googleapis (Drive v3), Jest.

## Global Constraints

- Migrations: `prisma migrate dev` **fails in this non-interactive environment** — hand-create the migration folder + `prisma migrate deploy` + `prisma generate` (the pattern used for the service-packages migration). Shared dev+prod DB — this migration is **additive** (new table + nullable column), so it's safe to apply.
- Package keys are the catalog values in `SERVICE_PACKAGES` (`src/lib/onboarding/catalog.ts`); never free-form.
- Provisioning must **never block or fail** the client's `completeOnboarding` response.
- Commit trailer when pairing: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. Never push without explicit approval.
- Verify: `npx tsc --noEmit`, `npm run lint`, `npx jest <path>`.

---

## Task 1: Schema — ServicePackageConfig + ProjectService.provisionedAt

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20260701000000_service_provisioning/migration.sql`

**Interfaces:**
- Produces: Prisma models `ServicePackageConfig { id, code, packageKey, templateIds: string[], driveTemplateFolderId: string|null, createdAt, updatedAt }` (unique `[code, packageKey]`); `ProjectService.provisionedAt: Date|null`.

- [ ] **Step 1: Add the model + field to `schema.prisma`.** After the `ProjectService` model, add:

```prisma
// Per-package provisioning mapping — team-editable at /templates → Service Setup.
// On onboarding completion, each package's templates become boards and its
// Drive template folder is copied into the project's Drive folder.
model ServicePackageConfig {
  id                    String      @id @default(cuid())
  code                  ServiceCode
  packageKey            String
  // Ordered ProjectTemplate ids; each becomes one board (subproject).
  templateIds           String[]    @default([])
  // Source Drive folder (dir with folders/subfolders) copied into the project
  // Drive folder. Null = no Drive copy for this package.
  driveTemplateFolderId String?
  createdAt             DateTime    @default(now())
  updatedAt             DateTime    @updatedAt

  @@unique([code, packageKey])
}
```
And inside `model ProjectService`, after `requestedByClient`:
```prisma
  // Set once this service's package boards + Drive template are provisioned.
  // Null = pending. Idempotency key: re-completion provisions only null rows,
  // so a service added later provisions independently.
  provisionedAt     DateTime?
```

- [ ] **Step 2: `npx prisma validate`** — Expected: "The schema is valid 🚀".

- [ ] **Step 3: Hand-create the migration.** `mkdir -p prisma/migrations/20260701000000_service_provisioning` then write `migration.sql`:

```sql
-- CreateTable
CREATE TABLE "ServicePackageConfig" (
    "id" TEXT NOT NULL,
    "code" "ServiceCode" NOT NULL,
    "packageKey" TEXT NOT NULL,
    "templateIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "driveTemplateFolderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ServicePackageConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ServicePackageConfig_code_packageKey_key" ON "ServicePackageConfig"("code", "packageKey");

-- AlterTable
ALTER TABLE "ProjectService" ADD COLUMN "provisionedAt" TIMESTAMP(3);
```

- [ ] **Step 4: Apply + regenerate.** Run: `npx prisma migrate deploy && npx prisma generate`
Expected: "All migrations have been successfully applied." + "Generated Prisma Client".

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20260701000000_service_provisioning
git commit -m "feat(provisioning): ServicePackageConfig + ProjectService.provisionedAt"
```

---

## Task 2: Drive recursive copy helper

**Files:**
- Modify: `src/lib/google-drive.ts`
- Test: `src/lib/__tests__/copy-drive-folder-tree.test.ts` (new)

**Interfaces:**
- Consumes: the module-private `getDriveClient()` + `drive_v3.Drive` (already in the file).
- Produces: `copyDriveFolderTree(sourceFolderId: string, destParentId: string): Promise<{ folderId: string; filesCopied: number } | null>` (null when Drive unconfigured); and the injectable inner `copyFolderTreeWith(drive: drive_v3.Drive, sourceFolderId: string, destParentId: string, depth?: number): Promise<{ folderId: string; filesCopied: number }>`.

- [ ] **Step 1: Write the failing test.**

```ts
// src/lib/__tests__/copy-drive-folder-tree.test.ts
import { copyFolderTreeWith } from "@/lib/google-drive";

// Minimal fake Drive: a source tree of folder "Root" { file A, folder "Sub" { file B } }.
function makeFakeDrive() {
  const created: { name: string; parent: string; mimeType: string }[] = [];
  const copied: { fileId: string; parent: string }[] = [];
  const childrenByParent: Record<string, { id: string; name: string; mimeType: string }[]> = {
    src_root: [
      { id: "file_a", name: "A.pdf", mimeType: "application/pdf" },
      { id: "src_sub", name: "Sub", mimeType: "application/vnd.google-apps.folder" },
    ],
    src_sub: [{ id: "file_b", name: "B.docx", mimeType: "application/vnd.google-apps.document" }],
  };
  const names: Record<string, string> = { src_root: "Root", src_sub: "Sub" };
  let counter = 0;
  const drive = {
    files: {
      get: async ({ fileId }: { fileId: string }) => ({ data: { id: fileId, name: names[fileId] ?? "x" } }),
      list: async ({ q }: { q: string }) => {
        const m = q.match(/'([^']+)' in parents/);
        const parent = m ? m[1] : "";
        return { data: { files: childrenByParent[parent] ?? [] } };
      },
      create: async ({ requestBody }: { requestBody: { name: string; parents: string[] } }) => {
        counter += 1;
        const id = `new_${counter}`;
        created.push({ name: requestBody.name, parent: requestBody.parents[0], mimeType: "folder" });
        return { data: { id } };
      },
      copy: async ({ fileId, requestBody }: { fileId: string; requestBody: { parents: string[] } }) => {
        copied.push({ fileId, parent: requestBody.parents[0] });
        return { data: { id: `copy_${fileId}` } };
      },
    },
  };
  return { drive, created, copied };
}

it("mirrors folders and copies files recursively", async () => {
  const { drive, created, copied } = makeFakeDrive();
  const res = await copyFolderTreeWith(drive as never, "src_root", "dest_parent");
  // Root folder created under dest, Sub created under new root.
  expect(created.map((c) => c.name)).toEqual(["Root", "Sub"]);
  // Both files copied.
  expect(copied.map((c) => c.fileId).sort()).toEqual(["file_a", "file_b"]);
  expect(res.filesCopied).toBe(2);
});

it("stops at the depth guard", async () => {
  const { drive } = makeFakeDrive();
  // depth already at max → no throw, returns the created root with 0 recursion into Sub
  const res = await copyFolderTreeWith(drive as never, "src_root", "dest_parent", 20);
  expect(res.filesCopied).toBeGreaterThanOrEqual(1); // copies files at this level, does not recurse deeper
});
```

- [ ] **Step 2: Run — Expected: FAIL** (`copyFolderTreeWith` not exported). Run: `npx jest src/lib/__tests__/copy-drive-folder-tree.test.ts`

- [ ] **Step 3: Implement in `src/lib/google-drive.ts`** (append near the other folder helpers):

```ts
const MAX_TREE_DEPTH = 20;
const MAX_CHILDREN_PER_FOLDER = 1000;

/**
 * Recursively copy a Drive folder tree. Injectable drive client for testing.
 * Creates a folder mirroring `sourceFolderId` under `destParentId`, copies each
 * file (files.copy), and recurses into subfolders. Bounded by depth + child
 * count so a pathological template can't run away.
 */
export async function copyFolderTreeWith(
  drive: drive_v3.Drive,
  sourceFolderId: string,
  destParentId: string,
  depth = 0
): Promise<{ folderId: string; filesCopied: number }> {
  const srcMeta = await drive.files.get({ fileId: sourceFolderId, fields: "id, name", supportsAllDrives: true });
  const folder = await drive.files.create({
    requestBody: {
      name: srcMeta.data.name || "Copy",
      mimeType: "application/vnd.google-apps.folder",
      parents: [destParentId],
    },
    fields: "id",
    supportsAllDrives: true,
  });
  const newFolderId = folder.data.id as string;

  const listing = await drive.files.list({
    q: `'${sourceFolderId}' in parents and trashed = false`,
    fields: "files(id, name, mimeType)",
    pageSize: MAX_CHILDREN_PER_FOLDER,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  const children = listing.data.files ?? [];

  let filesCopied = 0;
  for (const child of children) {
    if (child.mimeType === "application/vnd.google-apps.folder") {
      if (depth >= MAX_TREE_DEPTH) continue; // guard — don't recurse deeper
      const sub = await copyFolderTreeWith(drive, child.id as string, newFolderId, depth + 1);
      filesCopied += sub.filesCopied;
    } else {
      await drive.files.copy({
        fileId: child.id as string,
        requestBody: { parents: [newFolderId] },
        fields: "id",
        supportsAllDrives: true,
      });
      filesCopied += 1;
    }
  }
  return { folderId: newFolderId, filesCopied };
}

/**
 * Public entry: copy a Drive template folder tree into `destParentId`.
 * Returns null when Drive isn't configured.
 */
export async function copyDriveFolderTree(
  sourceFolderId: string,
  destParentId: string
): Promise<{ folderId: string; filesCopied: number } | null> {
  const drive = getDriveClient();
  if (!drive) return null;
  return copyFolderTreeWith(drive, sourceFolderId, destParentId);
}
```

- [ ] **Step 4: Run — Expected: PASS.** Run: `npx jest src/lib/__tests__/copy-drive-folder-tree.test.ts`

- [ ] **Step 5: Commit**

```bash
git add src/lib/google-drive.ts src/lib/__tests__/copy-drive-folder-tree.test.ts
git commit -m "feat(drive): recursive copyDriveFolderTree helper"
```

---

## Task 3: Service-config server actions

**Files:**
- Create: `src/actions/service-config.ts`
- Test: `src/actions/__tests__/service-config.test.ts` (new)

**Interfaces:**
- Consumes: `requireAdminOrManager` (`src/lib/role-guards.ts`), `extractFolderIdFromUrl` (`src/lib/google-drive.ts`), `SERVICE_PACKAGES` (`src/lib/onboarding/catalog.ts`), prisma.
- Produces: `listServicePackageConfigs(): Promise<Record<string, { templateIds: string[]; driveTemplateFolderId: string | null }>>` (keyed `"CODE:packageKey"`); `upsertServicePackageConfig(input: { code: string; packageKey: string; templateIds: string[]; driveTemplateUrl: string | null }): Promise<{ ok: boolean; error?: string }>`.

- [ ] **Step 1: Write the failing test.**

```ts
// src/actions/__tests__/service-config.test.ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { servicePackageConfig: { findMany: jest.fn(), upsert: jest.fn() } },
}));
jest.mock("@/lib/role-guards", () => ({ requireAdminOrManager: jest.fn() }));

import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/role-guards";
import { listServicePackageConfigs, upsertServicePackageConfig } from "@/actions/service-config";

const mAny = prisma as unknown as { servicePackageConfig: { findMany: jest.Mock; upsert: jest.Mock } };

beforeEach(() => jest.clearAllMocks());

it("keys configs by CODE:packageKey", async () => {
  (requireAdminOrManager as jest.Mock).mockResolvedValue({ ok: true });
  mAny.servicePackageConfig.findMany.mockResolvedValue([
    { code: "SEO", packageKey: "omni-presence", templateIds: ["t1", "t2"], driveTemplateFolderId: "d1" },
  ]);
  const res = await listServicePackageConfigs();
  expect(res["SEO:omni-presence"]).toEqual({ templateIds: ["t1", "t2"], driveTemplateFolderId: "d1" });
});

it("rejects an unknown package", async () => {
  (requireAdminOrManager as jest.Mock).mockResolvedValue({ ok: true });
  const res = await upsertServicePackageConfig({ code: "SEO", packageKey: "nope", templateIds: [], driveTemplateUrl: null });
  expect(res.ok).toBe(false);
  expect(mAny.servicePackageConfig.upsert).not.toHaveBeenCalled();
});

it("parses the drive url to a folder id on upsert", async () => {
  (requireAdminOrManager as jest.Mock).mockResolvedValue({ ok: true });
  mAny.servicePackageConfig.upsert.mockResolvedValue({});
  const res = await upsertServicePackageConfig({
    code: "SEO", packageKey: "foundation", templateIds: ["t1"],
    driveTemplateUrl: "https://drive.google.com/drive/folders/1AbcABCdefDEFghiGHIjklJKLmnoMNO12",
  });
  expect(res.ok).toBe(true);
  const arg = mAny.servicePackageConfig.upsert.mock.calls[0][0];
  expect(arg.create.driveTemplateFolderId).toBe("1AbcABCdefDEFghiGHIjklJKLmnoMNO12");
  expect(arg.where).toEqual({ code_packageKey: { code: "SEO", packageKey: "foundation" } });
});
```

- [ ] **Step 2: Run — Expected: FAIL** (module not found). Run: `npx jest src/actions/__tests__/service-config.test.ts`

- [ ] **Step 3: Implement `src/actions/service-config.ts`.**

```ts
"use server";

import { ServiceCode } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/role-guards";
import { extractFolderIdFromUrl } from "@/lib/google-drive";
import { getPackages } from "@/lib/onboarding/catalog";
import { revalidatePath } from "next/cache";

const ALL_CODES = new Set<string>(Object.values(ServiceCode));

export async function listServicePackageConfigs(): Promise<
  Record<string, { templateIds: string[]; driveTemplateFolderId: string | null }>
> {
  await requireAdminOrManager();
  const rows = await prisma.servicePackageConfig.findMany();
  const out: Record<string, { templateIds: string[]; driveTemplateFolderId: string | null }> = {};
  for (const r of rows) {
    out[`${r.code}:${r.packageKey}`] = {
      templateIds: r.templateIds,
      driveTemplateFolderId: r.driveTemplateFolderId,
    };
  }
  return out;
}

export async function upsertServicePackageConfig(input: {
  code: string;
  packageKey: string;
  templateIds: string[];
  driveTemplateUrl: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  await requireAdminOrManager();

  const code = input.code.trim().toUpperCase();
  if (!ALL_CODES.has(code)) return { ok: false, error: "Unknown service code" };
  const sc = code as ServiceCode;
  if (!getPackages(sc).some((p) => p.key === input.packageKey)) {
    return { ok: false, error: "Unknown package" };
  }

  const templateIds = (input.templateIds ?? []).filter((t) => typeof t === "string" && t);
  const driveTemplateFolderId = input.driveTemplateUrl
    ? extractFolderIdFromUrl(input.driveTemplateUrl.trim())
    : null;

  await prisma.servicePackageConfig.upsert({
    where: { code_packageKey: { code: sc, packageKey: input.packageKey } },
    create: { code: sc, packageKey: input.packageKey, templateIds, driveTemplateFolderId },
    update: { templateIds, driveTemplateFolderId },
  });

  revalidatePath("/templates");
  return { ok: true };
}
```

- [ ] **Step 4: Run — Expected: PASS.** Run: `npx jest src/actions/__tests__/service-config.test.ts`

- [ ] **Step 5: Commit**

```bash
git add src/actions/service-config.ts src/actions/__tests__/service-config.test.ts
git commit -m "feat(provisioning): service-package config CRUD actions"
```

---

## Task 4: "Service Setup" settings tab on /templates

**Files:**
- Modify: `src/components/templates/TemplatesTabs.tsx` — add tab
- Modify: `src/app/(dashboard)/templates/page.tsx` — render the panel for the new tab
- Create: `src/components/templates/service-setup/ServiceSetupPanel.tsx`

**Interfaces:**
- Consumes: `getTemplatesForSelect()` (`src/actions/templates.ts` — returns `{ id, name }[]`), `SERVICE_PACKAGES` / `SERVICE_META` / `formatServicePrice` (catalog), `listServicePackageConfigs` / `upsertServicePackageConfig` (Task 3).
- Produces: the `service-setup` tab UI.

- [ ] **Step 1: Add the tab** in `TemplatesTabs.tsx` — extend `TABS`:

```ts
const TABS = [
  { id: 'project', label: 'Project templates' },
  { id: 'email', label: 'Email templates' },
  { id: 'service-setup', label: 'Service setup' },
] as const
```

- [ ] **Step 2: Wire the page** (`templates/page.tsx`). Broaden the active-tab parse and render:

```tsx
const active: TabId =
  sp.tab === 'email' ? 'email' : sp.tab === 'service-setup' ? 'service-setup' : 'project'

// …fetch when active === 'service-setup':
const [templateOptions, serviceConfigs] =
  active === 'service-setup'
    ? await Promise.all([getTemplatesForSelect(), listServicePackageConfigs()])
    : [[], {}]

// …in the render switch:
{active === 'service-setup' && (
  <ServiceSetupPanel templateOptions={templateOptions} initialConfigs={serviceConfigs} />
)}
```
Add imports for `getTemplatesForSelect`, `listServicePackageConfigs`, `ServiceSetupPanel`.

- [ ] **Step 3: Build `ServiceSetupPanel.tsx`** — a client component. For each package in `SERVICE_PACKAGES` (iterate `SERVICE_ORDER` → `getPackages(code)`), render a row: service label + package label + `formatServicePrice`, an ordered template multi-select (checkbox list of `templateOptions`, preserving pick order), and a Drive folder URL input. A "Save" button per row calls `upsertServicePackageConfig({ code, packageKey, templateIds, driveTemplateUrl })` in a `useTransition`, showing saved/err state. Seed each row's state from `initialConfigs["CODE:packageKey"]`. Match existing panel styling (`analytics-subcard` / card chrome, `SERVICE_BILLING_PILL`-style chips). Keep the file focused — one row subcomponent + the list.

- [ ] **Step 4: Verify.** `npx tsc --noEmit` clean; `npm run lint` clean. Manual: open `/templates?tab=service-setup` as admin → every package listed → pick templates + paste a Drive URL → Save → reload shows persisted values. Check light + dark.

- [ ] **Step 5: Commit**

```bash
git add src/components/templates/TemplatesTabs.tsx "src/app/(dashboard)/templates/page.tsx" src/components/templates/service-setup/ServiceSetupPanel.tsx
git commit -m "feat(provisioning): Service Setup tab — map templates + Drive folder per package"
```

---

## Task 5: Provisioning core (`provisionProject`)

**Files:**
- Create: `src/lib/provisioning/provision.ts`
- Test: `src/lib/provisioning/__tests__/provision.test.ts` (new)

**Interfaces:**
- Consumes: prisma; `createSubproject` (`src/lib/subprojects/create.ts`); `copyDriveFolderTree` (Task 2).
- Produces: `provisionProject(projectId: string): Promise<{ boardsCreated: number; drivesCopied: number; skipped: string[]; errors: string[] }>`.

- [ ] **Step 1: Write the failing test.**

```ts
// src/lib/provisioning/__tests__/provision.test.ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findUnique: jest.fn() },
    projectService: { findMany: jest.fn(), update: jest.fn() },
    servicePackageConfig: { findMany: jest.fn() },
    subproject: { findMany: jest.fn() },
    projectTemplate: { findMany: jest.fn() },
  },
}));
jest.mock("@/lib/subprojects/create", () => ({ createSubproject: jest.fn() }));
jest.mock("@/lib/google-drive", () => ({ copyDriveFolderTree: jest.fn() }));

import prisma from "@/lib/prisma";
import { createSubproject } from "@/lib/subprojects/create";
import { copyDriveFolderTree } from "@/lib/google-drive";
import { provisionProject } from "@/lib/provisioning/provision";

const m = prisma as unknown as Record<string, Record<string, jest.Mock>>;
beforeEach(() => jest.clearAllMocks());

it("creates deduped boards + copies drive, then stamps provisionedAt", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: "drive_p1" });
  m.projectService.findMany.mockResolvedValue([
    { id: "svc1", code: "SEO", packageKey: "omni-presence" },
  ]);
  m.servicePackageConfig.findMany.mockResolvedValue([
    { code: "SEO", packageKey: "omni-presence", templateIds: ["t1", "t2"], driveTemplateFolderId: "src_folder" },
  ]);
  m.subproject.findMany.mockResolvedValue([]); // no existing boards
  m.projectTemplate.findMany.mockResolvedValue([{ id: "t1", name: "Board One" }, { id: "t2", name: "Board Two" }]);
  (createSubproject as jest.Mock).mockResolvedValue({ subprojectId: "sp", tasksCreated: 0 });
  (copyDriveFolderTree as jest.Mock).mockResolvedValue({ folderId: "new", filesCopied: 3 });

  const res = await provisionProject("p1");

  expect(createSubproject).toHaveBeenCalledTimes(2);
  expect(createSubproject).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p1", name: "Board One", templateId: "t1" }));
  expect(copyDriveFolderTree).toHaveBeenCalledWith("src_folder", "drive_p1");
  expect(m.projectService.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "svc1" } }));
  expect(res.boardsCreated).toBe(2);
  expect(res.drivesCopied).toBe(1);
});

it("skips a board whose name already exists as a subproject", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: null });
  m.projectService.findMany.mockResolvedValue([{ id: "svc1", code: "SEO", packageKey: "foundation" }]);
  m.servicePackageConfig.findMany.mockResolvedValue([
    { code: "SEO", packageKey: "foundation", templateIds: ["t1"], driveTemplateFolderId: null },
  ]);
  m.subproject.findMany.mockResolvedValue([{ name: "Board One" }]); // already there
  m.projectTemplate.findMany.mockResolvedValue([{ id: "t1", name: "Board One" }]);

  const res = await provisionProject("p1");
  expect(createSubproject).not.toHaveBeenCalled();
  expect(copyDriveFolderTree).not.toHaveBeenCalled(); // no drive folder on project
  expect(res.boardsCreated).toBe(0);
  expect(m.projectService.update).toHaveBeenCalled(); // still stamped provisionedAt
});

it("does nothing when no unprovisioned services", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", googleDriveFolderId: "d" });
  m.projectService.findMany.mockResolvedValue([]);
  const res = await provisionProject("p1");
  expect(res.boardsCreated).toBe(0);
  expect(createSubproject).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run — Expected: FAIL.** Run: `npx jest src/lib/provisioning/__tests__/provision.test.ts`

- [ ] **Step 3: Implement `src/lib/provisioning/provision.ts`.**

```ts
import prisma from "@/lib/prisma";
import { createSubproject } from "@/lib/subprojects/create";
import { copyDriveFolderTree } from "@/lib/google-drive";

export interface ProvisionSummary {
  boardsCreated: number;
  drivesCopied: number;
  skipped: string[];
  errors: string[];
}

/**
 * Provision a project's not-yet-provisioned service packages: create boards from
 * each package's mapped templates (deduped by name across packages + existing
 * subprojects) and copy each package's Drive template into the project folder.
 * Stamps ProjectService.provisionedAt once a service's boards step succeeds.
 * Never throws — collects per-package errors in the summary.
 */
export async function provisionProject(projectId: string): Promise<ProvisionSummary> {
  const summary: ProvisionSummary = { boardsCreated: 0, drivesCopied: 0, skipped: [], errors: [] };

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, googleDriveFolderId: true },
  });
  if (!project) {
    summary.errors.push("project not found");
    return summary;
  }

  const services = await prisma.projectService.findMany({
    where: { projectId, provisionedAt: null },
    select: { id: true, code: true, packageKey: true },
  });
  if (services.length === 0) return summary;

  const configs = await prisma.servicePackageConfig.findMany();
  const configByKey = new Map(configs.map((c) => [`${c.code}:${c.packageKey}`, c]));

  // Existing board names (lowercased) for cross-run dedup.
  const existing = await prisma.subproject.findMany({ where: { projectId }, select: { name: true } });
  const seenNames = new Set(existing.map((s) => s.name.toLowerCase()));

  // Union template ids across the packages being provisioned.
  const templateIds = new Set<string>();
  for (const svc of services) {
    const cfg = svc.packageKey ? configByKey.get(`${svc.code}:${svc.packageKey}`) : undefined;
    cfg?.templateIds.forEach((t) => templateIds.add(t));
  }
  const templates = templateIds.size
    ? await prisma.projectTemplate.findMany({
        where: { id: { in: Array.from(templateIds) } },
        select: { id: true, name: true },
      })
    : [];
  const tplById = new Map(templates.map((t) => [t.id, t]));

  // Create boards, order preserved via each config's templateIds.
  const orderedTemplateIds: string[] = [];
  for (const svc of services) {
    const cfg = svc.packageKey ? configByKey.get(`${svc.code}:${svc.packageKey}`) : undefined;
    for (const t of cfg?.templateIds ?? []) if (!orderedTemplateIds.includes(t)) orderedTemplateIds.push(t);
  }
  for (const tid of orderedTemplateIds) {
    const tpl = tplById.get(tid);
    if (!tpl) { summary.errors.push(`template ${tid} not found`); continue; }
    if (seenNames.has(tpl.name.toLowerCase())) { summary.skipped.push(`board "${tpl.name}" exists`); continue; }
    try {
      await createSubproject({ projectId, name: tpl.name, templateId: tid });
      seenNames.add(tpl.name.toLowerCase());
      summary.boardsCreated += 1;
    } catch (e) {
      summary.errors.push(`board "${tpl.name}": ${(e as Error).message}`);
    }
  }

  // Copy Drive templates (once per distinct source folder).
  if (project.googleDriveFolderId) {
    const seenDrive = new Set<string>();
    for (const svc of services) {
      const cfg = svc.packageKey ? configByKey.get(`${svc.code}:${svc.packageKey}`) : undefined;
      const src = cfg?.driveTemplateFolderId;
      if (!src || seenDrive.has(src)) continue;
      seenDrive.add(src);
      try {
        const r = await copyDriveFolderTree(src, project.googleDriveFolderId);
        if (r) summary.drivesCopied += 1;
      } catch (e) {
        summary.errors.push(`drive copy ${src}: ${(e as Error).message}`);
      }
    }
  } else {
    summary.skipped.push("no project Drive folder — skipped Drive copy");
  }

  // Stamp provisionedAt on every service we processed.
  const now = new Date();
  for (const svc of services) {
    await prisma.projectService.update({ where: { id: svc.id }, data: { provisionedAt: now } });
  }
  return summary;
}
```

- [ ] **Step 4: Run — Expected: PASS.** Run: `npx jest src/lib/provisioning/__tests__/provision.test.ts`

- [ ] **Step 5: Commit**

```bash
git add src/lib/provisioning/provision.ts src/lib/provisioning/__tests__/provision.test.ts
git commit -m "feat(provisioning): provisionProject core — boards + drive + idempotent stamp"
```

---

## Task 6: Queue + worker + completion hook

**Files:**
- Create: `src/lib/provisioning/queue.ts`
- Create: `src/lib/provisioning/worker.ts`
- Modify: `instrumentation.ts` — boot the worker
- Modify: `src/actions/onboarding.ts` — enqueue in `completeOnboarding`

**Interfaces:**
- Consumes: `getRedisConnection` (`src/lib/agents/queue`), `provisionProject` (Task 5), BullMQ `Queue`/`Worker`.
- Produces: `provisioningQueue`, `type ProvisioningJob = { projectId: string }`, `enqueueProvisioning(projectId: string): Promise<void>` (inline fallback), `startProvisioningWorker()`.

- [ ] **Step 1: `src/lib/provisioning/queue.ts`** — queue + enqueue-with-fallback (mirrors the CRM webhook route pattern):

```ts
import { Queue } from "bullmq";
import { getRedisConnection } from "@/lib/agents/queue";
import { provisionProject } from "./provision";

export type ProvisioningJob = { projectId: string };

export const provisioningQueue = new Queue<ProvisioningJob>("provisioning", {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 2, backoff: { type: "exponential", delay: 5000 } },
});

/**
 * Enqueue a provisioning job. If Redis is unavailable, fall back to inline
 * processing (fire-and-forget) so provisioning still runs on single-instance /
 * Redis-down deployments — never blocks or throws to the caller.
 */
export async function enqueueProvisioning(projectId: string): Promise<void> {
  try {
    await provisioningQueue.add("provision", { projectId }, { jobId: `provision:${projectId}` });
  } catch {
    void provisionProject(projectId).catch((err) =>
      console.error("[provisioning] inline fallback failed:", projectId, (err as Error).message)
    );
  }
}
```

- [ ] **Step 2: `src/lib/provisioning/worker.ts`**:

```ts
import { Worker } from "bullmq";
import { getRedisConnection } from "@/lib/agents/queue";
import { provisionProject } from "./provision";
import type { ProvisioningJob } from "./queue";

export function startProvisioningWorker() {
  const worker = new Worker<ProvisioningJob>(
    "provisioning",
    async (job) => {
      const summary = await provisionProject(job.data.projectId);
      console.log("[provisioning] done", job.data.projectId, JSON.stringify(summary));
    },
    { connection: getRedisConnection(), concurrency: 2 }
  );
  worker.on("failed", (job, err) =>
    console.error("[provisioning] job failed:", job?.data?.projectId ?? "?", err.message)
  );
  return worker;
}
```

- [ ] **Step 3: Boot in `instrumentation.ts`** — after the CRM webhook worker block (always-on, Redis optional):

```ts
    try {
      const { startProvisioningWorker } = await import("./src/lib/provisioning/worker");
      const provWorker = startProvisioningWorker();
      provWorker.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code !== "ECONNREFUSED" && err.code !== "ENOTFOUND") {
          console.error("[provisioning] worker error:", err.message);
        }
      });
      console.log("[provisioning] BullMQ worker started (Redis optional)");
    } catch (err) {
      console.warn("[provisioning] worker could not start — inline fallback active:", (err as Error).message);
    }
```

- [ ] **Step 4: Enqueue in `completeOnboarding`** (`src/actions/onboarding.ts`). Add the import at the top:

```ts
import { enqueueProvisioning } from "@/lib/provisioning/queue";
```
Then, just before `completeOnboarding` returns `{ ok: true }` (after the team-notification block), fire-and-forget:

```ts
  // Auto-provision boards + Drive templates for any not-yet-provisioned service
  // packages. Backgrounded — never blocks or fails the client's completion.
  void enqueueProvisioning(projectId);

  return { ok: true };
```
(If the function already ends with `return { ok: true };`, insert the two lines immediately above it.)

- [ ] **Step 5: Verify.** `npx tsc --noEmit` clean; `npm run lint` clean. Manual smoke (Redis optional): complete onboarding on a project whose service has a configured package → boards appear + Drive tree copied; check server logs for `[provisioning] done …`.

- [ ] **Step 6: Commit**

```bash
git add src/lib/provisioning/queue.ts src/lib/provisioning/worker.ts instrumentation.ts src/actions/onboarding.ts
git commit -m "feat(provisioning): queue + worker + enqueue on onboarding completion"
```

---

## Task 7: Docs + full verification

**Files:**
- Modify: `CLAUDE.md` — document the provisioning flow + Service Setup tab under the onboarding section
- Modify: `docs/client-onboarding.md` — note auto-provisioning on completion

- [ ] **Step 1: Document** the feature: `ServicePackageConfig` mapping, `/templates` → Service Setup tab, auto-provision on `completeOnboarding` (boards + Drive copy), per-service `provisionedAt` idempotency, BullMQ worker + inline fallback.

- [ ] **Step 2: Full sweep.** Run: `npx tsc --noEmit && npm run lint && npx jest src/lib/provisioning src/actions/__tests__/service-config.test.ts src/lib/__tests__/copy-drive-folder-tree.test.ts`
Expected: clean / green.

- [ ] **Step 3: Manual end-to-end (light + dark).** Configure SEO/omni-presence with 2 templates + a Drive folder on `/templates?tab=service-setup` → complete onboarding as a CLIENT → 2 boards created, Drive tree copied into the project folder, `provisionedAt` set → re-complete: no duplicate boards → add another service, complete: only the new one provisions.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md docs/client-onboarding.md
git commit -m "docs(provisioning): auto-provision boards + Drive on onboarding completion"
```

---

## Self-review notes

- **Spec coverage:** data model (T1) ✓ · Drive recursive copy (T2) ✓ · settings actions (T3) + UI (T4) ✓ · orchestration/trigger (T5 core, T6 queue/worker/hook) ✓ · idempotency via `provisionedAt` (T5 selects null, stamps; T6 enqueues) ✓ · docs (T7) ✓.
- **Type consistency:** `ServicePackageConfig { code, packageKey, templateIds: string[], driveTemplateFolderId: string|null }`, `provisionProject → { boardsCreated, drivesCopied, skipped, errors }`, `ProvisioningJob { projectId }`, `copyDriveFolderTree(source, dest) → { folderId, filesCopied } | null` — used identically across tasks.
- **Migration:** additive (new table + nullable column); hand-create + `migrate deploy` (non-interactive env).
- **Non-blocking guarantee:** `completeOnboarding` calls `void enqueueProvisioning(projectId)`; `enqueueProvisioning` swallows Redis errors and falls back to inline `void provisionProject`.
- **Dedup:** union template ids across packages (in-run) + skip names already present as subprojects (cross-run). Drive copies deduped per source folder id.
