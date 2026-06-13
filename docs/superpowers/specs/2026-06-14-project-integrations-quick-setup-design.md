# Project Integrations Quick-Setup — Design

**Date:** 2026-06-14
**Status:** Approved

## Problem

To wire a project's Google Drive folder, HighLevel sub-account, or WhatsApp group,
an admin must open the project → Settings. From the Projects list that's several
clicks per project. They want to do it inline from the per-project action menu.

## Goal

A **"Setup integrations"** item in the Projects-page per-project action menu that opens
a dialog with all three setups — Drive, HighLevel, WhatsApp — without leaving the list.

## Approach (chosen): extract shared components

The Drive + WhatsApp setup UIs currently live inline inside
`projects/[projectId]/settings/page.tsx`. The CRM one is already extracted
(`CrmLocationPicker`). To avoid duplicating ~150 lines of stateful UI, extract all
three integration sections into one self-loading panel reused by both surfaces.

### Components

1. **`ProjectIntegrationsPanel`** (`src/components/project/project-integrations-panel.tsx`)
   - `"use client"`, props: `{ projectId: string }`.
   - Self-loads on mount: `GET /api/projects/:id` (drive folder id + ghlLocation),
     plus `getProjectWhatsappGroup` / `getAvailableGroups` / `getProjectSubprojects`.
   - Renders three `<Card>`s with identical UI/behavior to today's settings page:
     - **Google Drive** — URL input → `validateDriveFolder` → `updateProjectDriveFolder`
       / `removeProjectDriveFolder` (connect / change / remove).
     - **HighLevel** — `CrmLocationPicker` + `setProjectGhlLocation`.
     - **WhatsApp** — group `<select>` + default-subproject `<select>` +
       `linkGroupToProject` / `unlinkGroupFromProject` / `updateGroupDefaultSubproject`.
   - Shows a spinner until the initial load resolves.

2. **`ProjectIntegrationsDialog`** (`src/components/project/project-integrations-dialog.tsx`)
   - Thin `<Dialog>` wrapper (`max-h-[85vh] overflow-y-auto`, ~560px) around the panel.

### Wiring

- **`projects-table.tsx`** — add `setIntegrationsTarget(project)` state + a
  `canManage`-gated **"Setup integrations"** menu item (Plug icon), and render
  `ProjectIntegrationsDialog` at the bottom next to the existing dialogs.
- **`settings/page.tsx`** — replace the three inline integration `<Card>`s (and their
  now-unused Drive/WhatsApp state + handlers) with `<ProjectIntegrationsPanel
  projectId={projectId} />`. Keep project name/description/delete + members.

## Tradeoff

Refactors the working settings page (mechanical cut-over). Payoff: one implementation,
two mount points — no drift. The panel does its own `/api/projects/:id` fetch, so the
settings page fetches that endpoint twice (negligible).

## Out of scope

New server actions (all exist), bulk multi-project setup, WhatsApp pairing itself
(still Admin → WhatsApp), changing the settings-page Drive/WA behavior.
