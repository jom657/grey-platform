# Tools → Photos page — design

**Date:** 2026-10-08 · **Status:** approved in chat, ready for a plan

## Why

Photo Optimization can only be managed from `/automations/photo-optimization`, which redirects MEMBERs. Its results table sits in Tools → GBP → Photos, and the GBP sidebar link is admin/manager only. MEMBERs, who do most of the day-to-day photo work, can't reach either place. Content, LSA and GBP each have a Tools page. Photos gets one too.

## Decisions (from the user)

- **Audience:** every team role (ADMIN / MANAGER / MEMBER). CLIENT stays blocked.
- **Settings:** every team role can edit every Photo setting, the WordPress login included. No new permission check: the photo actions already accept MEMBER (`requireAdminOrManager` in `src/lib/agents/auth.ts` allows ADMIN/MANAGER/MEMBER).
- **Testing:** **Run now** only. It respects the client's auto-publish setting. No separate test run that never publishes.
- **GBP tab:** the Photos table **moves** to the new page. Tools → GBP → Photos becomes a short link to it.

## Page: `/tools/photos`

`src/app/(dashboard)/tools/photos/page.tsx`, server component, `dynamic = "force-dynamic"`, guarded by `requireAdminOrManager()` (any team role). The header follows Content/GBP: the eyebrow "Tools · Photos" (emerald, `Images` icon), the title "Photos" and one line of description. Sidebar: add `{ title: "Photos", href: "/tools/photos", icon: Images }` to the `isTeam` group in `src/components/shared/sidebar.tsx`.

`?client=<clientAccountId>` selects a client. With no param, the page shows the overview. The view is a client component, `PhotosToolView` (`src/components/tools/photos/`).

### 1. Overview (all clients)

New action `listPhotoClients()` in `src/actions/photos.ts`. It returns one row per `ClientAccount` with `status: "ACTIVE"`, filtered to magnet-active clients with a magnet link (`client_status IS DISTINCT FROM false`, same rule as LSA / GBP). No exceptions for enrolled clients or clients with photos. All hub-active clients show only when the magnet DB isn't configured. Each row:

- `enrolled` (AutomationClient for `photo-optimization`)
- `checklist` from the pure helper `photoSetupChecklist()` (below)
- `lastRun` `{ at, ok, headline }` (newest `SkillRun` for the automation + client, same headline rule as `getPhotoPanelState`)
- `pending` = count of `PhotoCandidate` with `status = PENDING_APPROVAL`

Batched queries only (no per-client N+1). Table columns: client, on/off switch, checklist chips, last run, pending count, gear (Photo settings), Run now. Search box plus a filter (All / Enrolled / Needs setup). Clicking a row opens the detail (`?client=`).

### 2. Client detail

- **Client picker** (reuse `ClientSelect` from Tools → Content) + a back link to the overview.
- **Status bar:** the enrollment switch, auto-publish vs approval, last and next run, the checklist chips, **Settings** (opens the existing `PhotoSettingsSheet`) and **Run now**.
- **Run now:** calls a new `runPhotoClientNow(clientAccountId)` that resolves the `photo-optimization` automation id and delegates to the existing `runAutomationClientNow`. The button shows a spinner ("Running… usually 2–5 min"), then toasts the summary and reloads the table and history. It's disabled while running, when the automation isn't seeded, or when the client is missing AI Context.
- **Photos table:** the body of the current `GbpPhotosTab`, moved to `src/components/tools/photos/PhotoResultsTable.tsx` with behavior unchanged. The status strip moves into the status bar above.
- **Run history:** the last 10 runs for the client (`listClientRuns(automationId, clientAccountId)` already exists), each with time, status and the first line of the result. A row expands to the full text.

### Setup checklist helper

`src/lib/photos/checklist.ts` → `photoSetupChecklist(input)`. It's pure and unit-tested. The items mirror `buildRunContext`'s block order, so the chips predict the run:

| Item | OK when |
|---|---|
| AI Context | `aiContext` non-empty |
| Services | `parseServices(services).length > 0` |
| Locations | geoPoints set **or** `parseServiceArea(serviceArea, stateFromAddress(address))` non-empty ("from service area" variant) |
| Drive folder | `photosFolderId` or a project Drive folder or `clientDrive` |
| GBP linked | the client owns ≥ 1 GBP location. The overview calls `resolveGbpLinkage()` once (`locationsByClient`); the detail uses `getClientGbpLocationNames`. If the GBP API isn't configured, the item reads "unknown" rather than failing. |
| WordPress | creds set (optional; never blocks) |

`ready` = every required item is OK. The overview's "Needs setup" filter shows rows where `ready` is false.

## Changes elsewhere

- `GbpManagerView` Photos tab → a small card: "Photos moved to Tools → Photos" with a link to `/tools/photos?client=<id>`. Delete `GbpPhotosTab.tsx` after the move.
- In the moved code, the "Manage in Automations" link becomes "Automation schedule" and shows for ADMIN/MANAGER only (the page passes `role`).
- `revalidatePath` calls in `src/actions/photos.ts` add `/tools/photos`.
- CLAUDE.md Photo Optimization section: the UI line points to Tools → Photos.

## Out of scope

A test run that never publishes. Changing the global schedule or the agent instructions (those stay in Automations). Hiding the Automations sidebar link for MEMBERs.

## Testing

- Jest: `photoSetupChecklist` (each item, the service-area variant, WordPress optional) and `listPhotoClients` filtering (magnet-inactive dropped unless enrolled or has photos).
- `npx tsc --noEmit`, `npm run lint`.
- The user checks the page in light and dark mode themselves (`npm run dev`).
