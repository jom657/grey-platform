# Client Tour Guide — Design

**Date:** 2026-06-26
**Status:** Approved, pending implementation plan

## Problem

CLIENT users aren't familiar with MagnetOS. On first login they land on a
dashboard and, when they open a project, hit a dense tab bar (Board, Client
Details, Forms, Credentials, AI, Approvals, GHL, Activity) with no thread
telling them what anything is or what they're meant to do. We need a guided
tour that orients a brand-new client and stays available as a replayable
reference.

## Outcome

A **route-aware guided tour** (mode **C** from brainstorming — spotlight + durable
checklist) that:

- Auto-runs once for genuinely new clients, walking them across the
  **Dashboard → inside a Project → My Plan**.
- Leaves a durable **Getting-started checklist** on the dashboard for ongoing
  reference.
- Can be **replayed anytime** from a "Help & tour" entry in the sidebar footer.

Everything is CLIENT-only. No team-side behavior changes.

## Confirmed decisions

- **Form:** spotlight walkthrough **and** a persistent getting-started checklist
  card (not one or the other).
- **New-user detection:** auto-start when the user is a CLIENT, has never
  finished/skipped the tour, **and** none of their assigned projects has a
  single task card yet ("empty boards = nothing's happening yet = brand new").
- **Replay:** an always-available button; replay never depends on the
  new-user heuristic.
- **Coverage:** Dashboard, inside a Project (the dense tab bar), and the My Plan
  page — a multi-route tour, not a single-page overlay.
- **Engine:** custom, themed to the app's chrome — no third-party tour library.

## Architecture

### 1. Data model

Add one nullable column to `User`:

```prisma
clientTourSeenAt DateTime?   // null = never finished/skipped the client tour
```

- Meaningful only for CLIENT users.
- One migration applied to the shared VPS DB (`prisma migrate dev` against the
  `mm_shadow` shadow DB per CLAUDE.md).
- Set to `now()` when the tour is finished **or** skipped. Replay does not clear
  it (manual replay is independent of auto-start).

No table stores checklist completion — those states are computed live.

### 2. Server actions (`src/actions/client-tour.ts`, new)

All gate on `auth()` + `role === "CLIENT"` (non-clients get an inert state).

- `getClientTourState(): Promise<ClientTourState>`
  - Returns `{ shouldAutoStart, seenAt, primaryProjectId }`.
  - `shouldAutoStart = isClient && clientTourSeenAt == null && boardsEmpty`.
  - `boardsEmpty`: true when **no** assigned project (`clientUsers` link) has any
    `Task`. One `count` across the client's projects' tasks; `> 0` ⇒ not empty.
  - `primaryProjectId`: the client's first assigned project, **preferring one
    still `ONBOARDING`**, else first by `createdAt`. `null` if they have none.
- `markClientTourSeen(): Promise<void>` — sets `clientTourSeenAt = now()` (no-op
  if already set). Called on finish and on skip.
- `getClientChecklist(): Promise<ChecklistState>` — live-computed item flags for
  the Getting-started card:
  - `setupComplete`: onboarding complete across their projects (reuse
    `computeOnboardingCounts` — complete when no PENDING/IN_PROGRESS steps
    remain on any of their projects, or there is no onboarding to do).
  - `boardSeen`: at least one assigned project has ≥1 task card (mirrors the
    inverse of `boardsEmpty`).
  - `requestSubmitted`: ≥1 client-request ticket created by this user
    (`Task` in an `isClientRequests` subproject, created by them).
  - `hasApprovals`: ≥1 approval board exists on their projects (drives whether
    the "Review approvals" row is shown; reuse existing approvals access query).
  - Each is a boolean; the card renders ✓ / pending and deep-links.

### 3. Tour engine (`src/components/tour/`)

- **`ClientTourProvider.tsx`** — client component mounted once in
  `(dashboard)/layout.tsx` (CLIENT only). Holds `{ running, stepIndex }` in
  React state (survives client-side nav because the provider never unmounts) with
  a `sessionStorage` backup for hard reloads. Exposes context:
  `{ start(), stop(), state }`. On mount, calls `getClientTourState()`; if
  `shouldAutoStart`, starts the tour after a short settle delay.
- **`ClientTour.tsx`** — the spotlight renderer. For the active step:
  1. If `step.route` ≠ current pathname, `router.push(step.route)`.
  2. Wait for `document.querySelector([data-tour="<step.target>"])` to mount
     (MutationObserver + a ~2.5s timeout poll).
  3. On found: scroll into view, paint a fixed dimming overlay with a cut-out
     highlight around the element's bounding rect, render the popover card
     (title, body, step dots, Back / Next / Skip; Finish on last step).
  4. On timeout (target absent — e.g. a role-gated tab): **auto-advance** to the
     next step. No dead steps.
  - Recomputes the highlight rect on scroll/resize while a step is active.
  - Skip/Finish → `stop()` + `markClientTourSeen()`.
  - Themed with app tokens (`bg-card`, `border-border`, `text-foreground`,
    brand gradient on the primary button) — verified in light + dark.
- **`client-tour-steps.ts`** — the step catalog. Each step:
  `{ key, route, target, title, body, placement }`. `route` may be a function of
  `primaryProjectId` for project-phase steps. The provider passes
  `primaryProjectId` so those routes resolve; project-phase steps are dropped
  when it is `null`.
- **Cross-component trigger:** a tiny module-level event (or Zustand store) lets
  the sidebar "Help & tour" button and the checklist card's "Take the tour"
  button both call `start()` without prop-drilling.

### 4. Step catalog (≈14–16 steps, 3 phases)

**Phase A — Dashboard (`/dashboard`)**
1. Welcome — "Quick 30-second tour of your client portal."
2. Snapshot stats — how your work is tracking this week.
3. Request work — how to ask us for anything (highlights the launcher).
4. Resume/Finish-setup banner — only if present (auto-skips otherwise).
5. Getting-started checklist — your durable to-do list.

**Phase B — Inside a project (`/projects/[primaryProjectId]`)**
Highlight each surface in the tab bar / header (triggers are always rendered, so
no tab-switching needed; absent ones auto-skip):
6. Board — work in progress on your project.
7. Client Details — the business info we have on file.
8. Forms — view/update your onboarding answers anytime.
9. Approvals — review and sign off on what we send you.
10. Activity — a log of everything happening.
11. New request (header button) — same as the dashboard launcher, in context.
12. Analytics (header button) — your marketing results (if linked).
13. Finish setup pill — if onboarding is incomplete (auto-skips otherwise).

**Phase C — My Plan (`/plan`)**
14. Your services — what you're subscribed to.
15. Billing status & cadence — paid / active / pending and how often.
16. Add a service — request more work from us.

**End:** popover note — "Replay this tour anytime from Help (↙ sidebar)."

### 5. Getting-started checklist card (`ClientGettingStartedCard.tsx`)

- Rendered on the dashboard (CLIENT branch), near the top under the setup
  banner. Ordered rows with live ✓ from `getClientChecklist()`, each deep-links:
  - Finish account setup → onboarding wizard (only if not complete).
  - See your project board → primary project Board.
  - Submit your first request → opens the request launcher.
  - Review approvals → approvals (shown only when `hasApprovals`).
  - Check your plan → `/plan`.
- Collapsible. Carries a **"Take the tour"** button (calls `start()`).
- Auto-hides once every shown item is ✓ **and** `clientTourSeenAt` is set;
  always re-openable via the sidebar Help button. (The card itself never writes
  the seen flag — only the tour does.)

### 6. Replay entry (`SidebarFooter`)

- A CLIENT-only **"Help & tour"** item in the sidebar footer cluster. Click →
  `start()`. This is the always-available replay the user asked for.

### 7. Tour target hooks (`data-tour` attributes)

Add `data-tour="<key>"` to:

- **Sidebar** — Home link, Projects group, the new Help item.
- **Dashboard** — snapshot section, request launcher, setup banner, checklist
  card.
- **`project-page-tabs.tsx`** — each `TabsTrigger` (board, client-details, forms,
  approvals, activity, …) and the header New-request / Analytics buttons +
  Finish-setup pill.
- **Plan page** — services list, billing column header, Add-service button.

Resilient lookup means any conditional/role-gated target that isn't in the DOM
is simply skipped.

## Scoping / guards

- All tour actions gate on `auth()` + `role === "CLIENT"`.
- `getClientTourState` / `getClientChecklist` only ever read the caller's own
  `clientUsers`-linked projects — a client can't probe another client via the
  tour.
- Non-client roles never mount the provider (gated in the dashboard layout).

## Reused existing code (do not rebuild)

- `computeOnboardingCounts`, `getClientOnboardingBanners` — `src/actions/onboarding.ts`
- `getClientProjectsLite` — `src/actions/client-home.ts`
- Client-request ticket model (`isClientRequests` subproject, `Task` creator) —
  `src/actions/client-tickets.ts`
- Approvals access query — `src/actions/approvals.ts` / `src/lib/approvals/access.ts`
- `app-canvas` theme tokens, card chrome — `docs/ui-patterns.md`
- `SidebarFooter`, `Sidebar` — `src/components/shared/`
- `project-page-tabs.tsx` header + tab bar — `src/components/project/`

## Verification

- `npx prisma validate`, `npx tsc --noEmit`, `npm run lint`.
- Manual, as a CLIENT user, in **light + dark**:
  1. New client (no task cards, `clientTourSeenAt` null) → tour auto-starts on
     dashboard, walks all three phases, target-absent steps auto-skip, finishing
     sets the flag, re-login does not auto-pop.
  2. Replay from the sidebar Help button works regardless of flag/heuristic.
  3. Checklist items flip ✓ as their conditions are met; card hides when all
     done + seen; Help reopens it.
  4. A client with zero projects: dashboard phase only, no crash.
  5. Scoping: a client cannot surface another client's project via the tour
     (primary project resolves only within their own links).

## Out of scope (v1)

- Deep per-tab in-project spotlight that programmatically switches tabs (the
  `data-tour` hooks make this a cheap follow-up).
- Internationalization of tour copy.
- Tour-completion analytics / funnel tracking.
- Team/admin tours.
