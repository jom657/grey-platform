# Analytics Clients Admin Page — Design

**Status:** Draft
**Date:** 2026-05-18
**Scope:** Add an admin surface for the magnet DB `clients` table under the Analytics nav group: list, edit, create, and link projects.

## Goal

Today the analytics module reads from the external "magnet" Postgres but provides no way to inspect or maintain the `clients` rows that drive every report (GA id, Google Ads id, FB account, GHL location, LSA customer, etc.). When IDs are wrong or missing, the Analytics dashboard silently degrades. This page makes the `clients` table editable from inside MagnetOS so the team can fix ID drift without `psql`.

It also closes the loop on project ↔ client linking by surfacing the link from the Analytics side (Project Settings already has the inverse picker).

## Non-goals

- Bulk import / CSV upload of clients.
- Editing any other magnet table (only `clients`).
- Showing the per-platform metrics inline — those already live on the analytics dashboard and per-project AI Analytics tab.
- Audit log of who changed which field (call out as a future addition if needed).

## User-visible surface

### Navigation

The Analytics group in the sidebar (`src/components/shared/sidebar.tsx`, `analyticsItems`) expands from a single `Dashboard` link into a two-item group:

- **Dashboard** → `/analytics` (unchanged)
- **Clients** → `/analytics/clients` (new)

Both items remain `ADMIN | MANAGER` gated.

### `/analytics/clients` page

Server component renders an `AnalyticsCard variant="elevated"` with:

- **Header**: sparkles eyebrow + title "Analytics Clients" + count chip (e.g. *"66 clients"*) + right-side "+ New client" button.
- **Toolbar**: search input (filters business_name/client_name), status filter pill group (All / Active / Inactive).
- **Table** with columns:
  - **Business** — `business_name` (bold) + `client_name` subtext when different.
  - **Status** — pill: emerald "Active" / muted "Inactive".
  - **Project** — inline picker (popover). Shows linked MagnetOS project name or "Link a project ▾".
  - **Connections** — five small dots labeled GA / GAds / FB / LSA / GHL. Filled if the corresponding ID column is non-empty, hollow otherwise. Lets admins scan "is this client wired" at a glance.
  - **Website** — link icon (open in new tab) if `website` set.
  - **Actions** — "Edit" button (also opens on row click).

Default sort by `business_name ASC`. Search and status filter are client-side (66 rows fits comfortably).

### Edit / create sheet

Clicking a row or "+ New client" opens a right-side `Sheet` (max width `min(720px, 90vw)`). Form uses React Hook Form + Zod.

Field grouping inside the sheet:

1. **Identity** — `business_name` (required), `client_name`, `services`, `website`, `client_status` (toggle).
2. **Platform IDs** — `ga_id`, `google_ads_id`, `fb_account_id`, `ghl_location_id`, `lsa_customer_id`.
3. **Links & dashboards** — `client_drive`, `client_sheet`, `swydo_dasboard_link`, `geogrids`, `geogrid_links`, `review_link`, `advice_local_link`.

Footer: Cancel / Save. Create mode reuses the same form, calling `createMagnetClient` instead of `updateMagnetClient`. On success: toast, sheet stays open in "edit" mode for the freshly-created row so the user can keep wiring it up; the underlying table revalidates.

### Project ↔ client linking (both directions)

- **From Analytics → Project**: inline `ProjectInlinePicker` per row, popover with search. Backed by a new server action `linkMagnetClientToProject(magnetClientId, projectId | null)`. If the target project already has a different `magnetClientId`, the picker shows a single-step confirm overwrite UX (one project per client is the existing invariant — `Project.magnetClientId` has no unique constraint but the UI enforces 1:1).
- **From Project → Analytics**: already shipped via `MagnetClientPicker` on Project Settings. No new UI on that side; this spec only verifies the existing picker is reachable from Project Settings. If it isn't, fix as a one-line polish — out of scope to redesign.

## Data layer

### Magnet DB write surface

The magnet DB has been read-only by convention. This page is the first place where MagnetOS writes back. To bend the invariant safely:

- **`src/lib/magnet/db.ts`** gains a `magnetExecute(text, params)` helper that runs UPDATE/INSERT via the existing singleton pool and returns the `pg` result (we want `rowCount` and `rows` for `RETURNING`).
- A second optional env `MAGNET_DATABASE_URL_WRITE` is preferred when set; otherwise `MAGNET_DATABASE_URL` is used. This lets the read role stay read-only on the VPS while a separate write role drives admin writes.
- If neither URL grants the role write permission, the UPDATE fails loudly with the Postgres error surfaced to the toast. We do not pre-check permissions.
- Pool config: same `max: 5`; no separate pool — both URLs share one pool. (Trade-off: simpler; the rare write contends with reads. Acceptable for an admin page.)

### `src/lib/magnet/clients-admin.ts` (new)

Pure data module — no auth, no revalidation. Owns the column whitelist and the SQL.

```ts
export const EDITABLE_COLUMNS = [
  "client_name", "business_name", "services", "client_drive",
  "client_sheet", "website", "ga_id", "swydo_dasboard_link",
  "geogrids", "ghl_location_id", "fb_account_id", "google_ads_id",
  "lsa_customer_id", "geogrid_links", "review_link", "client_status",
  "advice_local_link",
] as const;

export type MagnetClientPatch = Partial<{ [K in typeof EDITABLE_COLUMNS[number]]: string | boolean | null }>;

export type MagnetClientRow = MagnetClientPatch & { id: number };

export async function listAllClients(): Promise<MagnetClientRow[]>;
export async function getMagnetClient(id: number): Promise<MagnetClientRow | null>;
export async function updateMagnetClient(id: number, patch: MagnetClientPatch): Promise<MagnetClientRow>;
export async function createMagnetClient(input: MagnetClientPatch & { business_name: string }): Promise<MagnetClientRow>;
```

Implementation notes:

- `updateMagnetClient` builds the SET clause from the patch's own keys, filtered against `EDITABLE_COLUMNS` (whitelist — never trusts caller keys). Empty strings normalize to `null`. Returns the updated row via `RETURNING *`.
- `createMagnetClient` requires `business_name`; same whitelist filter. Returns the new row.
- All SQL parameterized via `$1, $2, …` — no string concatenation of values.
- `listAllClients` issues one `SELECT * FROM clients ORDER BY business_name`. The join to `Project.magnetClientId` is resolved by the server action layer (different DB), not in the magnet query.

### `src/actions/analytics-clients.ts` (new)

All actions wrapped in `requireAdminOrManager()`.

```ts
listClientsWithProjects(): Promise<Array<MagnetClientRow & {
  linkedProject: { id: string; name: string } | null;
}>>

getClientWithProject(magnetClientId: number): same shape, single row.

updateClient(id: number, patch: MagnetClientPatch): Promise<MagnetClientRow>

createClient(input: MagnetClientPatch & { business_name: string }): Promise<MagnetClientRow>

linkMagnetClientToProject(
  magnetClientId: number,
  projectId: string | null,
  opts?: { reassign?: boolean }
): Promise<void>
```

- `linkMagnetClientToProject` is a new server action — distinct from the existing `linkProjectToMagnetClient(projectId, magnetClientId)` because it pivots on the magnet client. Implementation: if `projectId` is null, clear every Project whose `magnetClientId === magnetClientId`. If non-null, check whether the target project already has a different link; if so and `opts.reassign !== true`, throw a structured error so the UI can show a confirm dialog. If reassign, clear the target's old link, then set it to this magnetClientId. Wrapped in a single Prisma transaction.
- All mutations call `revalidatePath("/analytics/clients")` and `revalidatePath("/analytics")` (the dashboard depends on the same client list).

### Validation

Shared Zod schema `magnetClientPatchSchema` in `src/lib/magnet/clients-admin-schema.ts`:

- All fields optional except `business_name` on create.
- String fields: `.trim().max(255)` for varchars; `.trim().max(2048)` for `text` columns (`geogrid_links`, `review_link`, `advice_local_link`).
- `client_status`: boolean.
- IDs (`ga_id`, `google_ads_id`, etc.): no format validation — magnet pipeline does not enforce format, and we don't want to block edits on legacy data.
- URL-shaped fields (`website`, `client_drive`, `client_sheet`, `swydo_dasboard_link`): trimmed, no protocol enforcement, no `.url()` validation. (Decision: rather show the bad value than refuse to save; users will notice broken links faster than they'd notice failed saves.)

## UI components

All under `src/components/analytics/clients/`:

| File | Type | Purpose |
|------|------|---------|
| `ClientsAdminView.tsx` | client | Owns sheet state, search filter, status filter. Mounts header + toolbar + table + sheet. |
| `ClientsTable.tsx` | client | Renders the table. Receives clients + projectOptions as props. |
| `ProjectInlinePicker.tsx` | client | Per-row popover for linking project. Mirrors `MagnetClientPicker.tsx` shape, inverted direction. Handles the reassign-confirm flow inline. |
| `ConnectionDots.tsx` | client | Pure presentational; takes the 5 IDs, returns labeled dots. |
| `ClientEditSheet.tsx` | client | RHF + Zod form; field groups; create / edit mode; submit handler. |

Server-side host: `src/app/(dashboard)/analytics/clients/page.tsx`:

```tsx
export default async function Page() {
  await requireAdminOrManager();
  const [clients, projectOptions] = await Promise.all([
    listClientsWithProjects(),
    listProjectsForPicker(),
  ]);
  return <ClientsAdminView clients={clients} projectOptions={projectOptions} />;
}
```

`listProjectsForPicker()` is a new tiny helper in `src/actions/analytics-clients.ts` — returns `{ id, name, magnetClientId }[]` for every MagnetOS project (sorted by name).

A `loading.tsx` mirrors the analytics dashboard's skeleton pattern.

## Styling

Page lives inside `(dashboard)` layout so `app-canvas` chrome applies automatically. Container is `AnalyticsCard variant="elevated"`. Table uses the global `.dark .app-canvas table` rules (uppercase headers, hairline dividers, hover row tint) — no custom table chrome.

Connection dots: 6px filled circle in `text-emerald-400` when the ID exists, 6px hollow ring in `text-muted-foreground/40` otherwise. Label below the dot in `text-[10px] uppercase tracking-wide`.

The sheet header uses the standard icon-chip + sparkles eyebrow pattern documented in `CLAUDE.md`.

## Error handling

- Network / SQL failures → toast (`sonner`) with the Postgres error message; form stays open so the user can retry.
- Permission denied on the magnet DB → toast points to "Check `MAGNET_DATABASE_URL_WRITE` configuration."
- Reassign-on-link → inline `AlertDialog` inside the picker popover.
- Empty `business_name` on create → RHF field-level error.
- Optimistic UI: none. The sheet awaits the mutation, then revalidates. Tradeoff: a beat slower; in exchange, we never show a stale row after a save that actually failed.

## Testing

No automated tests are added in this pass (the project does not currently have a test runner wired). Manual verification checklist instead:

- [ ] Edit each field, save, refresh — value persists.
- [ ] Toggle `client_status` — table pill updates.
- [ ] Create a new client with only `business_name` → row appears, defaults nullable.
- [ ] Inline picker: link → unlink → relink to a different project.
- [ ] Inline picker: link to a project already linked elsewhere → confirm dialog appears → reassign succeeds, old link clears.
- [ ] Existing Project Settings `MagnetClientPicker` still works (inverse direction).
- [ ] `/analytics` dashboard still renders after edits.
- [ ] Dark + light mode both look right.
- [ ] Magnet write fails when only `MAGNET_DATABASE_URL` (read role) is set → error toast.

## Open questions

None blocking. Documented for follow-up:

- **Audit log** — if the team mis-edits an ID and breaks analytics for a client, no recovery beyond `git blame` on the DB. A `MagnetClientEdit` log table in the MagnetOS DB could record `{userId, magnetClientId, before, after, at}` per save. Out of scope for v1.
- **Magnet pipeline overwrite** — if the upstream magnet pipeline re-imports the clients table from another source (e.g. a Google Sheet), our edits could be overwritten. Verify with the pipeline owner; if it does, this becomes a one-way fight unless the pipeline is taught to skip edited rows.

## Files touched (summary)

- `src/components/shared/sidebar.tsx` — add Clients item to analyticsItems.
- `src/lib/magnet/db.ts` — add `magnetExecute`, prefer `MAGNET_DATABASE_URL_WRITE` env.
- `src/lib/magnet/clients-admin.ts` (new) — data layer.
- `src/lib/magnet/clients-admin-schema.ts` (new) — Zod schema.
- `src/actions/analytics-clients.ts` (new) — server actions.
- `src/app/(dashboard)/analytics/clients/page.tsx` (new) — page entry.
- `src/app/(dashboard)/analytics/clients/loading.tsx` (new) — skeleton.
- `src/components/analytics/clients/ClientsAdminView.tsx` (new).
- `src/components/analytics/clients/ClientsTable.tsx` (new).
- `src/components/analytics/clients/ProjectInlinePicker.tsx` (new).
- `src/components/analytics/clients/ConnectionDots.tsx` (new).
- `src/components/analytics/clients/ClientEditSheet.tsx` (new).
- `CLAUDE.md` — add a short note to the Analytics Module + Environment Variables sections flagging that writes happen here and require `MAGNET_DATABASE_URL_WRITE` (or upgrading the existing `MAGNET_DATABASE_URL` user's role).
