# Analytics Clients Admin Page — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `/analytics/clients` — an admin surface that lists every row of the magnet DB `clients` table, lets admins edit all fields, create new clients, and link/unlink MagnetOS projects from the same page.

**Architecture:** Add a narrow, whitelisted write surface on top of the existing read-only magnet pool (`magnetExecute` in `lib/magnet/db.ts`, optional `MAGNET_DATABASE_URL_WRITE` env). A new data module `lib/magnet/clients-admin.ts` owns all SQL; server actions in `actions/analytics-clients.ts` wrap it with `requireAdminOrManager()` gating and `revalidatePath`. UI is a single page with an `AnalyticsCard` table + right-side `Sheet` for edit/create + inline popover for project linking.

**Tech Stack:** Next.js App Router (server components + server actions), Prisma (MagnetOS DB), `pg` (magnet DB), React Hook Form + Zod, shadcn/ui (Sheet, Popover, Switch, Input, Table), sonner toasts. Tailwind v4 + `app-canvas` chrome.

**Spec:** [`docs/superpowers/specs/2026-05-18-analytics-clients-admin-design.md`](../specs/2026-05-18-analytics-clients-admin-design.md)

**Project note on TDD:** The repo has no test runner wired (per spec). Verification per task uses `npx tsc --noEmit`, `npm run lint`, and manual checks the user runs in `npm run dev`. Per user preference, **do not auto-start `npm run dev`** — leave that to the user.

---

## File map

**New:**
- `src/lib/magnet/clients-admin.ts` — data layer (SQL, whitelist).
- `src/lib/magnet/clients-admin-schema.ts` — Zod schema for patches.
- `src/actions/analytics-clients.ts` — server actions (gated, revalidated).
- `src/app/(dashboard)/analytics/clients/page.tsx` — page entry.
- `src/app/(dashboard)/analytics/clients/loading.tsx` — skeleton.
- `src/components/analytics/clients/ClientsAdminView.tsx` — page shell + sheet state.
- `src/components/analytics/clients/ClientsTable.tsx` — table.
- `src/components/analytics/clients/ProjectInlinePicker.tsx` — per-row project popover.
- `src/components/analytics/clients/ConnectionDots.tsx` — 5-dot connection scanner.
- `src/components/analytics/clients/ClientEditSheet.tsx` — RHF form sheet.

**Modify:**
- `src/lib/magnet/db.ts` — add `magnetExecute`, prefer `MAGNET_DATABASE_URL_WRITE`.
- `src/components/shared/sidebar.tsx` — add Clients item to `analyticsItems`.
- `CLAUDE.md` — document the write env + new page.

---

## Task 1: Magnet DB write surface

**Files:**
- Modify: `src/lib/magnet/db.ts`

- [ ] **Step 1: Replace the file with a version that supports writes**

```ts
import { Pool, type QueryResult, type QueryResultRow } from "pg";

const globalForMagnet = globalThis as unknown as {
  magnetReadPool: Pool | undefined;
  magnetWritePool: Pool | undefined;
};

function createPool(connectionString: string): Pool {
  return new Pool({ connectionString, max: 5, idleTimeoutMillis: 30_000 });
}

function getReadPool(): Pool {
  const url = process.env.MAGNET_DATABASE_URL;
  if (!url) {
    throw new Error(
      "MAGNET_DATABASE_URL is not set — analytics features are disabled."
    );
  }
  if (!globalForMagnet.magnetReadPool) {
    globalForMagnet.magnetReadPool = createPool(url);
  }
  return globalForMagnet.magnetReadPool;
}

function getWritePool(): Pool {
  // Prefer a dedicated write URL; fall back to the main URL so a single
  // upgraded user works without extra config.
  const url = process.env.MAGNET_DATABASE_URL_WRITE ?? process.env.MAGNET_DATABASE_URL;
  if (!url) {
    throw new Error(
      "MAGNET_DATABASE_URL(_WRITE) is not set — analytics admin writes are disabled."
    );
  }
  // If both envs point at the same string, reuse the read pool.
  if (
    process.env.MAGNET_DATABASE_URL_WRITE == null ||
    process.env.MAGNET_DATABASE_URL_WRITE === process.env.MAGNET_DATABASE_URL
  ) {
    return getReadPool();
  }
  if (!globalForMagnet.magnetWritePool) {
    globalForMagnet.magnetWritePool = createPool(url);
  }
  return globalForMagnet.magnetWritePool;
}

export async function magnetQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: ReadonlyArray<unknown> = []
): Promise<T[]> {
  const result = await getReadPool().query<T>(text, params as unknown[]);
  return result.rows;
}

export async function magnetExecute<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: ReadonlyArray<unknown> = []
): Promise<QueryResult<T>> {
  return getWritePool().query<T>(text, params as unknown[]);
}

export function isMagnetConfigured(): boolean {
  return !!process.env.MAGNET_DATABASE_URL;
}
```

- [ ] **Step 2: Type check**

Run: `npx tsc --noEmit`
Expected: PASS (no new errors).

- [ ] **Step 3: Lint**

Run: `npm run lint`
Expected: PASS (no new errors in this file).

- [ ] **Step 4: Commit**

```bash
git add src/lib/magnet/db.ts
git commit -m "$(cat <<'EOF'
feat(analytics): add magnetExecute write helper with optional MAGNET_DATABASE_URL_WRITE

Keeps the existing read pool untouched. Writes prefer a separate
URL when set, else fall back to the main URL so a single upgraded
user works with no extra config.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: Zod schema for client patches

**Files:**
- Create: `src/lib/magnet/clients-admin-schema.ts`

- [ ] **Step 1: Write the schema**

```ts
import { z } from "zod";

const trimToNull = (v: unknown) => {
  if (typeof v !== "string") return v;
  const t = v.trim();
  return t.length === 0 ? null : t;
};

const optStr = (max: number) =>
  z.preprocess(trimToNull, z.string().max(max).nullable().optional());

export const EDITABLE_COLUMNS = [
  "client_name",
  "business_name",
  "services",
  "client_drive",
  "client_sheet",
  "website",
  "ga_id",
  "swydo_dasboard_link",
  "geogrids",
  "ghl_location_id",
  "fb_account_id",
  "google_ads_id",
  "lsa_customer_id",
  "geogrid_links",
  "review_link",
  "client_status",
  "advice_local_link",
] as const;

export type EditableColumn = (typeof EDITABLE_COLUMNS)[number];

// varchar columns get the 255 cap, text columns get 2048.
const TEXT_COLUMNS: ReadonlySet<EditableColumn> = new Set([
  "geogrid_links",
  "review_link",
  "advice_local_link",
]);

export const magnetClientPatchSchema = z.object({
  client_name: optStr(255),
  business_name: optStr(255),
  services: optStr(255),
  client_drive: optStr(255),
  client_sheet: optStr(255),
  website: optStr(255),
  ga_id: optStr(255),
  swydo_dasboard_link: optStr(255),
  geogrids: optStr(255),
  ghl_location_id: optStr(255),
  fb_account_id: optStr(255),
  google_ads_id: optStr(255),
  lsa_customer_id: optStr(255),
  geogrid_links: optStr(2048),
  review_link: optStr(2048),
  client_status: z.boolean().nullable().optional(),
  advice_local_link: optStr(2048),
});

export type MagnetClientPatch = z.infer<typeof magnetClientPatchSchema>;

export const magnetClientCreateSchema = magnetClientPatchSchema.extend({
  business_name: z.preprocess(trimToNull, z.string().min(1, "Business name is required").max(255)),
});

export type MagnetClientCreate = z.infer<typeof magnetClientCreateSchema>;

// Used by the data layer when building the SET clause — guards against
// accidental column injection from caller-provided keys.
export function isEditableColumn(key: string): key is EditableColumn {
  return (EDITABLE_COLUMNS as readonly string[]).includes(key);
}

export { TEXT_COLUMNS };
```

- [ ] **Step 2: Type check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src/lib/magnet/clients-admin-schema.ts
git commit -m "$(cat <<'EOF'
feat(analytics): zod schema + editable-column whitelist for magnet clients

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: Data layer (`clients-admin.ts`)

**Files:**
- Create: `src/lib/magnet/clients-admin.ts`

- [ ] **Step 1: Write the module**

```ts
import { magnetQuery, magnetExecute } from "./db";
import {
  EDITABLE_COLUMNS,
  isEditableColumn,
  type MagnetClientPatch,
  type MagnetClientCreate,
} from "./clients-admin-schema";

export type MagnetClientRow = {
  id: number;
  client_name: string | null;
  business_name: string | null;
  services: string | null;
  client_drive: string | null;
  client_sheet: string | null;
  website: string | null;
  ga_id: string | null;
  swydo_dasboard_link: string | null;
  geogrids: string | null;
  ghl_location_id: string | null;
  fb_account_id: string | null;
  google_ads_id: string | null;
  lsa_customer_id: string | null;
  geogrid_links: string | null;
  review_link: string | null;
  client_status: boolean | null;
  advice_local_link: string | null;
};

const SELECT_COLUMNS = ["id", ...EDITABLE_COLUMNS].join(", ");

export async function listAllClients(): Promise<MagnetClientRow[]> {
  return magnetQuery<MagnetClientRow>(
    `SELECT ${SELECT_COLUMNS} FROM clients ORDER BY LOWER(COALESCE(business_name, client_name, '')) ASC`
  );
}

export async function getMagnetClient(id: number): Promise<MagnetClientRow | null> {
  const rows = await magnetQuery<MagnetClientRow>(
    `SELECT ${SELECT_COLUMNS} FROM clients WHERE id = $1 LIMIT 1`,
    [id]
  );
  return rows[0] ?? null;
}

// Builds an UPDATE from the patch's own keys, filtered to the whitelist.
// Empty strings have already been normalized to null by the schema's preprocess.
export async function updateMagnetClient(
  id: number,
  patch: MagnetClientPatch
): Promise<MagnetClientRow> {
  const entries = Object.entries(patch).filter(
    ([k, v]) => isEditableColumn(k) && v !== undefined
  );
  if (entries.length === 0) {
    const existing = await getMagnetClient(id);
    if (!existing) throw new Error(`Client ${id} not found`);
    return existing;
  }
  const setClauses = entries.map(([k], i) => `${k} = $${i + 1}`).join(", ");
  const values = entries.map(([, v]) => v);
  values.push(id);
  const result = await magnetExecute<MagnetClientRow>(
    `UPDATE clients SET ${setClauses} WHERE id = $${values.length} RETURNING ${SELECT_COLUMNS}`,
    values
  );
  const row = result.rows[0];
  if (!row) throw new Error(`Client ${id} not found`);
  return row;
}

export async function createMagnetClient(
  input: MagnetClientCreate
): Promise<MagnetClientRow> {
  const entries = Object.entries(input).filter(
    ([k, v]) => isEditableColumn(k) && v !== undefined
  );
  if (entries.length === 0) {
    throw new Error("At least business_name is required");
  }
  const cols = entries.map(([k]) => k).join(", ");
  const placeholders = entries.map((_, i) => `$${i + 1}`).join(", ");
  const values = entries.map(([, v]) => v);
  const result = await magnetExecute<MagnetClientRow>(
    `INSERT INTO clients (${cols}) VALUES (${placeholders}) RETURNING ${SELECT_COLUMNS}`,
    values
  );
  const row = result.rows[0];
  if (!row) throw new Error("Insert returned no row");
  return row;
}
```

- [ ] **Step 2: Type check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src/lib/magnet/clients-admin.ts
git commit -m "$(cat <<'EOF'
feat(analytics): data layer for magnet clients admin (list/get/update/create)

Whitelisted columns only — caller keys are filtered before going
anywhere near the SET/INSERT clause. All values parameterized.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: Server actions (`analytics-clients.ts`)

**Files:**
- Create: `src/actions/analytics-clients.ts`

- [ ] **Step 1: Write the actions**

```ts
"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import {
  listAllClients,
  getMagnetClient,
  updateMagnetClient,
  createMagnetClient,
  type MagnetClientRow,
} from "@/lib/magnet/clients-admin";
import {
  magnetClientPatchSchema,
  magnetClientCreateSchema,
} from "@/lib/magnet/clients-admin-schema";
import { isMagnetConfigured } from "@/lib/magnet/db";

export type LinkedProject = { id: string; name: string } | null;

export type ClientWithProject = MagnetClientRow & { linkedProject: LinkedProject };

async function joinProjects(rows: MagnetClientRow[]): Promise<ClientWithProject[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const projects = await prisma.project.findMany({
    where: { magnetClientId: { in: ids } },
    select: { id: true, name: true, magnetClientId: true },
  });
  // 1:N possible in the DB; UI enforces 1:1 so just pick the first match per client.
  const byClientId = new Map<number, { id: string; name: string }>();
  for (const p of projects) {
    if (p.magnetClientId != null && !byClientId.has(p.magnetClientId)) {
      byClientId.set(p.magnetClientId, { id: p.id, name: p.name });
    }
  }
  return rows.map((r) => ({ ...r, linkedProject: byClientId.get(r.id) ?? null }));
}

export async function listClientsWithProjects(): Promise<ClientWithProject[]> {
  await requireAdminOrManager();
  if (!isMagnetConfigured()) return [];
  const rows = await listAllClients();
  return joinProjects(rows);
}

export async function getClientWithProject(id: number): Promise<ClientWithProject | null> {
  await requireAdminOrManager();
  const row = await getMagnetClient(id);
  if (!row) return null;
  const [joined] = await joinProjects([row]);
  return joined ?? null;
}

export async function updateClient(
  id: number,
  patch: unknown
): Promise<ClientWithProject> {
  await requireAdminOrManager();
  const parsed = magnetClientPatchSchema.parse(patch);
  const row = await updateMagnetClient(id, parsed);
  const [joined] = await joinProjects([row]);
  revalidatePath("/analytics/clients");
  revalidatePath("/analytics");
  return joined!;
}

export async function createClient(input: unknown): Promise<ClientWithProject> {
  await requireAdminOrManager();
  const parsed = magnetClientCreateSchema.parse(input);
  const row = await createMagnetClient(parsed);
  const [joined] = await joinProjects([row]);
  revalidatePath("/analytics/clients");
  revalidatePath("/analytics");
  return joined!;
}

export type ProjectOption = {
  id: string;
  name: string;
  magnetClientId: number | null;
};

export async function listProjectsForPicker(): Promise<ProjectOption[]> {
  await requireAdminOrManager();
  const projects = await prisma.project.findMany({
    select: { id: true, name: true, magnetClientId: true },
    orderBy: { name: "asc" },
  });
  return projects;
}

export class LinkConflictError extends Error {
  constructor(
    public readonly targetProjectId: string,
    public readonly targetProjectName: string,
    public readonly conflictingMagnetClientId: number
  ) {
    super(
      `Project "${targetProjectName}" is already linked to a different magnet client (${conflictingMagnetClientId}).`
    );
    this.name = "LinkConflictError";
  }
}

/**
 * Pivots on the magnet client. Distinct from linkProjectToMagnetClient
 * which pivots on the project.
 *
 * - projectId === null  → clear every Project whose magnetClientId === magnetClientId.
 * - projectId !== null  → if target project already has a different magnetClientId
 *   and opts.reassign !== true, throw LinkConflictError.
 *   Otherwise: clear the target project's old link, clear any other project
 *   currently holding this magnetClientId, then set target = magnetClientId.
 *   All in one transaction.
 */
export async function linkMagnetClientToProject(
  magnetClientId: number,
  projectId: string | null,
  opts: { reassign?: boolean } = {}
): Promise<void> {
  await requireAdminOrManager();

  if (projectId === null) {
    await prisma.project.updateMany({
      where: { magnetClientId },
      data: { magnetClientId: null },
    });
    revalidatePath("/analytics/clients");
    revalidatePath("/analytics");
    return;
  }

  await prisma.$transaction(async (tx) => {
    const target = await tx.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true, magnetClientId: true },
    });
    if (!target) throw new Error(`Project ${projectId} not found`);

    if (
      target.magnetClientId != null &&
      target.magnetClientId !== magnetClientId &&
      !opts.reassign
    ) {
      throw new LinkConflictError(target.id, target.name, target.magnetClientId);
    }

    // Clear any other project currently holding this magnet client.
    await tx.project.updateMany({
      where: { magnetClientId, NOT: { id: projectId } },
      data: { magnetClientId: null },
    });

    await tx.project.update({
      where: { id: projectId },
      data: { magnetClientId },
    });
  });

  revalidatePath("/analytics/clients");
  revalidatePath("/analytics");
  revalidatePath(`/projects/${projectId}`);
}
```

- [ ] **Step 2: Type check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Lint**

Run: `npm run lint`
Expected: PASS for the new file.

- [ ] **Step 4: Commit**

```bash
git add src/actions/analytics-clients.ts
git commit -m "$(cat <<'EOF'
feat(analytics): server actions for clients admin + bidirectional project linking

linkMagnetClientToProject pivots on the magnet client (opposite of
the existing linkProjectToMagnetClient) and surfaces a structured
LinkConflictError when the target project is already linked
elsewhere, so the UI can confirm + reassign in one step.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: `ConnectionDots` component (small, no deps)

**Files:**
- Create: `src/components/analytics/clients/ConnectionDots.tsx`

- [ ] **Step 1: Write the component**

```tsx
import { cn } from "@/lib/utils";

type Conn = { label: string; set: boolean };

export function ConnectionDots({
  ga, gads, fb, lsa, ghl,
}: {
  ga: string | null;
  gads: string | null;
  fb: string | null;
  lsa: string | null;
  ghl: string | null;
}) {
  const conns: Conn[] = [
    { label: "GA",   set: !!ga },
    { label: "GAds", set: !!gads },
    { label: "FB",   set: !!fb },
    { label: "LSA",  set: !!lsa },
    { label: "GHL",  set: !!ghl },
  ];
  return (
    <div className="flex items-center gap-2">
      {conns.map((c) => (
        <div key={c.label} className="flex flex-col items-center gap-0.5">
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              c.set
                ? "bg-emerald-400 shadow-[0_0_4px_rgba(52,211,153,0.6)]"
                : "ring-1 ring-inset ring-muted-foreground/40"
            )}
            aria-label={`${c.label} ${c.set ? "set" : "missing"}`}
          />
          <span className="text-[9px] uppercase tracking-wide text-muted-foreground/70">
            {c.label}
          </span>
        </div>
      ))}
    </div>
  );
}
```

- [ ] **Step 2: Type check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src/components/analytics/clients/ConnectionDots.tsx
git commit -m "$(cat <<'EOF'
feat(analytics): ConnectionDots — 5-dot visual scanner for client wiring

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: `ProjectInlinePicker` component

**Files:**
- Create: `src/components/analytics/clients/ProjectInlinePicker.tsx`

- [ ] **Step 1: Write the component**

```tsx
"use client";

import { useMemo, useState, useTransition } from "react";
import { Check, ChevronDown, Loader2, Search, Unlink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { linkMagnetClientToProject, type ProjectOption } from "@/actions/analytics-clients";
import { cn } from "@/lib/utils";

export function ProjectInlinePicker({
  magnetClientId,
  linkedProjectId,
  linkedProjectName,
  projectOptions,
  onChanged,
}: {
  magnetClientId: number;
  linkedProjectId: string | null;
  linkedProjectName: string | null;
  projectOptions: ProjectOption[];
  onChanged?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [pending, startTransition] = useTransition();

  // Confirm-overwrite state when target project already has a different link
  const [conflict, setConflict] = useState<{
    projectId: string;
    projectName: string;
    existingClientId: number;
  } | null>(null);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return projectOptions;
    return projectOptions.filter((o) => o.name.toLowerCase().includes(q));
  }, [projectOptions, filter]);

  const doLink = (projectId: string | null, reassign = false) => {
    startTransition(async () => {
      try {
        await linkMagnetClientToProject(magnetClientId, projectId, { reassign });
        setOpen(false);
        setConflict(null);
        onChanged?.();
      } catch (err) {
        // Server actions serialize errors — match on message shape.
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("already linked to a different magnet client")) {
          // The server action throws LinkConflictError but Next.js
          // strips the class on transport — re-derive from the option.
          const target = projectOptions.find((p) => p.id === projectId);
          if (target && target.magnetClientId != null) {
            setConflict({
              projectId: target.id,
              projectName: target.name,
              existingClientId: target.magnetClientId,
            });
            return;
          }
        }
        toast.error(msg || "Failed to update project link");
      }
    });
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-[12px] font-normal max-w-[180px]"
            disabled={pending}
          >
            {pending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 opacity-60 shrink-0" />
            )}
            <span className="truncate">
              {linkedProjectName ?? "Link a project"}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[280px] p-0 overflow-hidden">
          <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search projects…"
              className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
              autoFocus
            />
          </div>
          <div className="max-h-[240px] overflow-y-auto py-1">
            {filtered.length === 0 && (
              <p className="px-3 py-4 text-[12px] text-muted-foreground text-center">
                No matches
              </p>
            )}
            {filtered.map((o) => {
              const selected = o.id === linkedProjectId;
              const linkedElsewhere =
                o.magnetClientId != null && o.magnetClientId !== magnetClientId;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => doLink(o.id)}
                  className={cn(
                    "w-full flex items-center gap-2 px-3 py-1.5 text-[13px] text-left hover:bg-muted/60 transition-colors",
                    selected && "bg-primary/8"
                  )}
                  disabled={pending}
                >
                  <Check
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      selected ? "text-primary" : "text-transparent"
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium truncate">{o.name}</p>
                    {linkedElsewhere && (
                      <p className="text-[11px] text-amber-500 truncate">
                        Currently linked to client #{o.magnetClientId}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
          {linkedProjectId != null && (
            <div className="border-t border-border/60 px-2 py-1.5">
              <button
                type="button"
                onClick={() => doLink(null)}
                disabled={pending}
                className="w-full flex items-center gap-2 px-2 py-1.5 text-[12px] text-muted-foreground hover:text-rose-500 hover:bg-rose-500/8 rounded-md transition-colors"
              >
                <Unlink className="h-3.5 w-3.5" />
                Unlink
              </button>
            </div>
          )}
        </PopoverContent>
      </Popover>

      <AlertDialog open={conflict !== null} onOpenChange={(o) => !o && setConflict(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reassign project link?</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="font-medium">{conflict?.projectName}</span> is
              currently linked to magnet client #{conflict?.existingClientId}.
              Reassigning it to this client will clear that previous link.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (conflict) doLink(conflict.projectId, true);
              }}
              disabled={pending}
            >
              Reassign
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
```

- [ ] **Step 2: Verify `alert-dialog` exists**

Run: `ls src/components/ui/alert-dialog.tsx`
Expected: file exists. If it doesn't, run `npx shadcn@latest add alert-dialog` and commit the generated file before continuing.

- [ ] **Step 3: Type check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/components/analytics/clients/ProjectInlinePicker.tsx
git commit -m "$(cat <<'EOF'
feat(analytics): ProjectInlinePicker — inverse-direction project linker for clients page

Mirrors MagnetClientPicker but pivots on the magnet client. Surfaces
a confirm-and-reassign dialog when the target project is already
linked elsewhere.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 7: `ClientEditSheet` component

**Files:**
- Create: `src/components/analytics/clients/ClientEditSheet.tsx`

- [ ] **Step 1: Write the component**

```tsx
"use client";

import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  magnetClientPatchSchema, magnetClientCreateSchema,
  type MagnetClientPatch, type MagnetClientCreate,
} from "@/lib/magnet/clients-admin-schema";
import { updateClient, createClient, type ClientWithProject } from "@/actions/analytics-clients";

type Mode = "edit" | "create";

export function ClientEditSheet({
  open, onOpenChange, mode, client, onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: Mode;
  client: ClientWithProject | null;
  onSaved: (saved: ClientWithProject) => void;
}) {
  const schema = mode === "create" ? magnetClientCreateSchema : magnetClientPatchSchema;
  type FormShape = MagnetClientPatch & Partial<MagnetClientCreate>;

  const defaults: FormShape = client
    ? {
        client_name: client.client_name,
        business_name: client.business_name,
        services: client.services,
        client_drive: client.client_drive,
        client_sheet: client.client_sheet,
        website: client.website,
        ga_id: client.ga_id,
        swydo_dasboard_link: client.swydo_dasboard_link,
        geogrids: client.geogrids,
        ghl_location_id: client.ghl_location_id,
        fb_account_id: client.fb_account_id,
        google_ads_id: client.google_ads_id,
        lsa_customer_id: client.lsa_customer_id,
        geogrid_links: client.geogrid_links,
        review_link: client.review_link,
        client_status: client.client_status ?? false,
        advice_local_link: client.advice_local_link,
      }
    : { client_status: false };

  const {
    register, handleSubmit, reset, watch, setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormShape>({
    resolver: zodResolver(schema) as never,
    defaultValues: defaults,
  });

  // Reset form whenever the selected client (or mode) changes.
  useEffect(() => { reset(defaults); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [client?.id, mode]);

  const status = watch("client_status");

  const onSubmit = handleSubmit(async (values) => {
    try {
      const saved =
        mode === "create"
          ? await createClient(values)
          : await updateClient(client!.id, values);
      toast.success(mode === "create" ? "Client created" : "Saved");
      onSaved(saved);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    }
  });

  // Field renderer: keeps the JSX below scannable.
  const F = ({ name, label, full }: { name: keyof FormShape; label: string; full?: boolean }) => (
    <div className={full ? "col-span-2" : undefined}>
      <Label htmlFor={String(name)} className="text-[12px] text-muted-foreground">{label}</Label>
      <Input
        id={String(name)}
        {...register(name as never)}
        defaultValue={(defaults[name] as string | null) ?? ""}
        className="mt-1"
      />
      {errors[name] && (
        <p className="mt-1 text-[11px] text-rose-500">{String(errors[name]?.message ?? "")}</p>
      )}
    </div>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-[720px] overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{mode === "create" ? "New client" : client?.business_name ?? "Edit client"}</SheetTitle>
          <SheetDescription>
            {mode === "create"
              ? "Add a client to the magnet DB. Only Business name is required."
              : `Magnet client #${client?.id}`}
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={onSubmit} className="mt-6 space-y-8 px-4 pb-6">
          {/* Identity */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-semibold tracking-tight">Identity</h3>
            <div className="grid grid-cols-2 gap-3">
              <F name="business_name" label="Business name (required)" />
              <F name="client_name" label="Client name" />
              <F name="services" label="Services" full />
              <F name="website" label="Website" full />
              <div className="col-span-2 flex items-center justify-between rounded-md border border-border/60 px-3 py-2">
                <div>
                  <Label className="text-[13px]">Status</Label>
                  <p className="text-[11px] text-muted-foreground">Active clients appear in analytics summaries.</p>
                </div>
                <Switch
                  checked={!!status}
                  onCheckedChange={(v) => setValue("client_status", v, { shouldDirty: true })}
                />
              </div>
            </div>
          </section>

          {/* Platform IDs */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-semibold tracking-tight">Platform IDs</h3>
            <div className="grid grid-cols-2 gap-3">
              <F name="ga_id" label="GA ID" />
              <F name="google_ads_id" label="Google Ads ID" />
              <F name="fb_account_id" label="Facebook Account ID" />
              <F name="ghl_location_id" label="GHL Location ID" />
              <F name="lsa_customer_id" label="LSA Customer ID" />
            </div>
          </section>

          {/* Links & dashboards */}
          <section className="space-y-3">
            <h3 className="text-[13px] font-semibold tracking-tight">Links &amp; dashboards</h3>
            <div className="grid grid-cols-2 gap-3">
              <F name="client_drive" label="Client Drive" full />
              <F name="client_sheet" label="Client Sheet" full />
              <F name="swydo_dasboard_link" label="Swydo dashboard" full />
              <F name="geogrids" label="Geogrids" full />
              <F name="geogrid_links" label="Geogrid links" full />
              <F name="review_link" label="Review link" full />
              <F name="advice_local_link" label="AdviceLocal link" full />
            </div>
          </section>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/60">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              {mode === "create" ? "Create" : "Save"}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
```

- [ ] **Step 2: Type check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src/components/analytics/clients/ClientEditSheet.tsx
git commit -m "$(cat <<'EOF'
feat(analytics): ClientEditSheet — RHF + Zod form for editing/creating magnet clients

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 8: `ClientsTable` component

**Files:**
- Create: `src/components/analytics/clients/ClientsTable.tsx`

- [ ] **Step 1: Write the component**

```tsx
"use client";

import { ExternalLink, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ConnectionDots } from "./ConnectionDots";
import { ProjectInlinePicker } from "./ProjectInlinePicker";
import type { ClientWithProject, ProjectOption } from "@/actions/analytics-clients";

export function ClientsTable({
  clients,
  projectOptions,
  onEdit,
  onRefresh,
}: {
  clients: ClientWithProject[];
  projectOptions: ProjectOption[];
  onEdit: (client: ClientWithProject) => void;
  onRefresh: () => void;
}) {
  if (clients.length === 0) {
    return (
      <div className="py-14 text-center text-[13px] text-muted-foreground">
        No clients match your filters.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr>
            <th className="text-left">Business</th>
            <th className="text-left">Status</th>
            <th className="text-left">Project</th>
            <th className="text-left">Connections</th>
            <th className="text-left">Website</th>
            <th className="text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          {clients.map((c) => {
            const businessName = c.business_name ?? c.client_name ?? `Client #${c.id}`;
            const subline = c.client_name && c.client_name !== c.business_name ? c.client_name : null;
            return (
              <tr
                key={c.id}
                className="cursor-pointer"
                onClick={() => onEdit(c)}
              >
                <td>
                  <div className="font-medium truncate max-w-[280px]">{businessName}</div>
                  {subline && (
                    <div className="text-[11px] text-muted-foreground truncate max-w-[280px]">{subline}</div>
                  )}
                </td>
                <td>
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[11px]",
                      c.client_status
                        ? "bg-emerald-500/12 text-emerald-500 ring-1 ring-inset ring-emerald-500/25 border-transparent"
                        : "bg-muted/40 text-muted-foreground border-transparent"
                    )}
                  >
                    {c.client_status ? "Active" : "Inactive"}
                  </Badge>
                </td>
                <td onClick={(e) => e.stopPropagation()}>
                  <ProjectInlinePicker
                    magnetClientId={c.id}
                    linkedProjectId={c.linkedProject?.id ?? null}
                    linkedProjectName={c.linkedProject?.name ?? null}
                    projectOptions={projectOptions}
                    onChanged={onRefresh}
                  />
                </td>
                <td>
                  <ConnectionDots
                    ga={c.ga_id}
                    gads={c.google_ads_id}
                    fb={c.fb_account_id}
                    lsa={c.lsa_customer_id}
                    ghl={c.ghl_location_id}
                  />
                </td>
                <td onClick={(e) => e.stopPropagation()}>
                  {c.website ? (
                    <a
                      href={c.website.startsWith("http") ? c.website : `https://${c.website}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[12px] text-primary hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open
                    </a>
                  ) : (
                    <span className="text-[12px] text-muted-foreground/60">—</span>
                  )}
                </td>
                <td className="text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => { e.stopPropagation(); onEdit(c); }}
                    className="h-7 gap-1 text-[12px]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
```

- [ ] **Step 2: Type check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src/components/analytics/clients/ClientsTable.tsx
git commit -m "$(cat <<'EOF'
feat(analytics): ClientsTable — full client list w/ inline project picker + connection scanner

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 9: `ClientsAdminView` wiring

**Files:**
- Create: `src/components/analytics/clients/ClientsAdminView.tsx`

- [ ] **Step 1: Write the view**

```tsx
"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, Sparkles } from "lucide-react";
import { AnalyticsCard } from "@/components/analytics/AnalyticsCard";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ClientsTable } from "./ClientsTable";
import { ClientEditSheet } from "./ClientEditSheet";
import type { ClientWithProject, ProjectOption } from "@/actions/analytics-clients";

type StatusFilter = "all" | "active" | "inactive";

export function ClientsAdminView({
  clients: initialClients,
  projectOptions,
}: {
  clients: ClientWithProject[];
  projectOptions: ProjectOption[];
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const [clients, setClients] = useState(initialClients);
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<"edit" | "create">("edit");
  const [selected, setSelected] = useState<ClientWithProject | null>(null);

  const refresh = () => startTransition(() => router.refresh());

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return clients.filter((c) => {
      if (status === "active" && !c.client_status) return false;
      if (status === "inactive" && c.client_status) return false;
      if (!q) return true;
      return (
        (c.business_name ?? "").toLowerCase().includes(q) ||
        (c.client_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [clients, filter, status]);

  const onEdit = (c: ClientWithProject) => {
    setSheetMode("edit");
    setSelected(c);
    setSheetOpen(true);
  };

  const onCreate = () => {
    setSheetMode("create");
    setSelected(null);
    setSheetOpen(true);
  };

  const onSaved = (saved: ClientWithProject) => {
    setClients((prev) => {
      const idx = prev.findIndex((c) => c.id === saved.id);
      if (idx === -1) return [saved, ...prev];
      const next = [...prev];
      next[idx] = saved;
      return next;
    });
    if (sheetMode === "create") {
      setSheetMode("edit");
      setSelected(saved);
    } else {
      setSelected(saved);
    }
    refresh();
  };

  return (
    <div className="px-4 sm:px-6 py-6">
      <AnalyticsCard variant="elevated" accent="primary">
        <div className="px-5 pt-5 pb-3 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted-foreground">
              <Sparkles className="h-3.5 w-3.5" /> Analytics
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">Clients</h1>
            <p className="mt-1 text-[13px] text-muted-foreground">
              {clients.length} client{clients.length === 1 ? "" : "s"} in the magnet DB.
            </p>
          </div>
          <Button onClick={onCreate} className="gap-1.5">
            <Plus className="h-4 w-4" /> New client
          </Button>
        </div>

        <div className="px-5 pb-4 flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 rounded-md border border-border/60 bg-card/40 px-3 py-1.5 min-w-[260px]">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search business name…"
              className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="flex items-center gap-1">
            {(["all", "active", "inactive"] as StatusFilter[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatus(s)}
                className={cn(
                  "px-2.5 py-1 rounded-md text-[12px] capitalize transition-colors",
                  status === s
                    ? "bg-primary/15 text-primary ring-1 ring-inset ring-primary/25"
                    : "text-muted-foreground hover:bg-muted/50"
                )}
              >
                {s}
              </button>
            ))}
          </div>
          <div className="ml-auto text-[12px] text-muted-foreground">
            Showing {filtered.length} of {clients.length}
          </div>
        </div>

        <div className="px-2 pb-5">
          <ClientsTable
            clients={filtered}
            projectOptions={projectOptions}
            onEdit={onEdit}
            onRefresh={refresh}
          />
        </div>
      </AnalyticsCard>

      <ClientEditSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        mode={sheetMode}
        client={selected}
        onSaved={onSaved}
      />
    </div>
  );
}
```

- [ ] **Step 2: Type check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src/components/analytics/clients/ClientsAdminView.tsx
git commit -m "$(cat <<'EOF'
feat(analytics): ClientsAdminView — shell wiring (filter, sheet state, refresh)

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 10: Page route + loading skeleton

**Files:**
- Create: `src/app/(dashboard)/analytics/clients/page.tsx`
- Create: `src/app/(dashboard)/analytics/clients/loading.tsx`

- [ ] **Step 1: Write the page**

```tsx
// src/app/(dashboard)/analytics/clients/page.tsx
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import {
  listClientsWithProjects,
  listProjectsForPicker,
} from "@/actions/analytics-clients";
import { isMagnetConfigured } from "@/lib/magnet/db";
import { ClientsAdminView } from "@/components/analytics/clients/ClientsAdminView";

export const dynamic = "force-dynamic";

export default async function AnalyticsClientsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const role = session.user.role;
  if (role !== "ADMIN" && role !== "MANAGER") redirect("/dashboard");

  if (!isMagnetConfigured()) {
    return (
      <div className="px-4 sm:px-6 py-6">
        <div className="rounded-2xl border border-border/60 p-6 text-[13px] text-muted-foreground">
          Analytics is not configured. Set <code>MAGNET_DATABASE_URL</code> to enable.
        </div>
      </div>
    );
  }

  const [clients, projectOptions] = await Promise.all([
    listClientsWithProjects(),
    listProjectsForPicker(),
  ]);

  return <ClientsAdminView clients={clients} projectOptions={projectOptions} />;
}
```

- [ ] **Step 2: Write the loading skeleton**

```tsx
// src/app/(dashboard)/analytics/clients/loading.tsx
export default function Loading() {
  return (
    <div className="px-4 sm:px-6 py-6">
      <div className="rounded-2xl border border-border/60 p-6 space-y-4 animate-pulse">
        <div className="h-6 w-48 rounded bg-muted/40" />
        <div className="h-4 w-64 rounded bg-muted/30" />
        <div className="space-y-2 pt-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-10 rounded-md bg-muted/20" />
          ))}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Verify imports resolve**

Run: `npx tsc --noEmit`
Expected: PASS. If `@/lib/auth` is wrong (some projects export it elsewhere), grep for the existing dashboard pages' auth import and match:

Run: `grep -rn "import { auth }" src/app/\(dashboard\)/analytics/page.tsx`

- [ ] **Step 4: Commit**

```bash
git add src/app/\(dashboard\)/analytics/clients/page.tsx src/app/\(dashboard\)/analytics/clients/loading.tsx
git commit -m "$(cat <<'EOF'
feat(analytics): /analytics/clients page + loading skeleton

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 11: Sidebar nav entry

**Files:**
- Modify: `src/components/shared/sidebar.tsx` (around line 206)

- [ ] **Step 1: Add the Clients item**

Find the existing `analyticsItems` block:

```ts
const analyticsItems: NavItemDef[] = isAdminOrManager
  ? [{ title: "Dashboard", href: "/analytics", icon: BarChart3 }]
  : [];
```

Replace with:

```ts
const analyticsItems: NavItemDef[] = isAdminOrManager
  ? [
      { title: "Dashboard", href: "/analytics", icon: BarChart3 },
      { title: "Clients", href: "/analytics/clients", icon: Building2 },
    ]
  : [];
```

`Building2` is already imported in this file (used by `settingsItems` → Departments). No new import needed.

- [ ] **Step 2: Type check**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Verify the active-highlight matcher**

Open `src/components/shared/sidebar.tsx` and find where active state is computed for nav items. Confirm that the matcher uses an "exact path or startsWith with trailing slash" rule (i.e. `/analytics/clients` does NOT trigger the highlight for `/analytics`). If it uses a naive `startsWith` and the Dashboard row stays highlighted on `/analytics/clients`, fix the matcher to: `pathname === href || pathname.startsWith(href + "/")`. Commit any fix separately.

- [ ] **Step 4: Commit**

```bash
git add src/components/shared/sidebar.tsx
git commit -m "$(cat <<'EOF'
feat(analytics): sidebar — add Clients item under Analytics group

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 12: CLAUDE.md doc update

**Files:**
- Modify: `CLAUDE.md` (Analytics Module section + Environment Variables section)

- [ ] **Step 1: Document the write env**

In the **Environment Variables** section, find the `MAGNET_DATABASE_URL` entry and add directly beneath it:

```env
# Analytics admin writes — optional. When set, /analytics/clients edits/inserts use this
# write-capable role. Falls back to MAGNET_DATABASE_URL if unset (so upgrading the
# existing user's role works with no extra config).
MAGNET_DATABASE_URL_WRITE="postgresql://writer:***@host:5432/magnet"
```

- [ ] **Step 2: Document the new page**

In the **Analytics Module → Routes** subsection, change the `/analytics` bullet to a multi-line group:

```md
- **Routes**:
  - `/analytics` — main overview. KPI grid + Leads-per-day sparkline + Overall Analysis card + Client Health Score card + Detailed per-platform sections.
  - `/analytics/clients` — admin-only list of every magnet `clients` row with inline edit (sheet), create, and per-row project linking. Backed by `actions/analytics-clients.ts` and `lib/magnet/clients-admin.ts`. Writes go through `magnetExecute` and require `MAGNET_DATABASE_URL_WRITE` (or an upgraded `MAGNET_DATABASE_URL` user). Editable columns are whitelisted in `lib/magnet/clients-admin-schema.ts`.
  - **Project-level**: every project's "AI Analytics" tab (`ProjectAnalyticsTab.tsx`) renders the same Detailed sections scoped to that project's linked magnet client. Surfaced inside the project layout via `project-page-tabs.tsx`.
```

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "$(cat <<'EOF'
docs: document /analytics/clients page + MAGNET_DATABASE_URL_WRITE

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 13: End-to-end verification

- [ ] **Step 1: Run final type check + lint**

```bash
npx tsc --noEmit
npm run lint
```

Both should PASS with no new errors.

- [ ] **Step 2: Hand off to user for manual verification**

Tell the user the work is ready and list the manual checks from the spec for them to run in `npm run dev`:

1. Sidebar shows `Analytics → Clients`. Click it.
2. Page lists all magnet clients with status pill, project picker, connection dots, website link, edit button.
3. Search filters by business/client name. Status filter (All/Active/Inactive) works.
4. Click any row → sheet opens with full form. Edit a field → Save → toast → value persists after page refresh.
5. Toggle Status → table pill updates.
6. Click "+ New client" → enter only Business name → Create → new row appears at top.
7. In the Project column, link a project. Then unlink it. Then link to a project already linked elsewhere → confirm dialog → Reassign → succeeds, previous link clears.
8. Open Project Settings on any project → existing `MagnetClientPicker` still works (inverse direction).
9. `/analytics` dashboard still renders fine after edits.
10. Verify dark mode + light mode both look right.
11. Temporarily unset `MAGNET_DATABASE_URL_WRITE` and confirm: if `MAGNET_DATABASE_URL` user has write rights, edits still work; if it's read-only, you should see the Postgres permission error in a toast.

**Do not start the dev server automatically** — the user runs it themselves (per memory).

---

## Self-review (filled in before handoff)

**Spec coverage:**

| Spec requirement | Task |
|---|---|
| `/analytics/clients` route | Task 10 |
| Sidebar Clients item | Task 11 |
| Table with business / status / project / connections / website / actions | Tasks 5, 8 |
| Edit sheet with three field groups | Task 7 |
| Create flow ("+ New client") | Tasks 7, 9 |
| Inline project picker (popover) | Task 6 |
| Reassign-confirm UX | Task 6 |
| `magnetExecute` + `MAGNET_DATABASE_URL_WRITE` env | Task 1 |
| `clients-admin.ts` data layer (list/get/update/create) | Task 3 |
| `clients-admin-schema.ts` Zod whitelist | Task 2 |
| `analytics-clients.ts` server actions + auth gate + revalidate | Task 4 |
| `linkMagnetClientToProject` (inverse of existing action) | Task 4 |
| `listProjectsForPicker` helper | Task 4 |
| Connection dots scanner | Task 5 |
| Loading skeleton | Task 10 |
| CLAUDE.md updates | Task 12 |
| Manual verification checklist | Task 13 |

No gaps.

**Placeholder scan:** No TBD/TODO/vague steps. All code blocks complete.

**Type consistency:**
- `ClientWithProject`, `ProjectOption`, `MagnetClientPatch`, `MagnetClientCreate`, `MagnetClientRow` defined once each and referenced by identical names everywhere.
- Server actions `listClientsWithProjects`, `updateClient`, `createClient`, `linkMagnetClientToProject`, `listProjectsForPicker` — names match between Tasks 4, 6, 7, 9, 10.
- `linkMagnetClientToProject` signature `(magnetClientId, projectId | null, opts?)` — used consistently in Tasks 4 and 6.
- `EDITABLE_COLUMNS` defined in Task 2, imported in Task 3.
