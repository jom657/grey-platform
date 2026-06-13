# One-step "Invite Client" — Design

**Date:** 2026-06-14
**Status:** Approved

## Problem

Onboarding a CLIENT user currently takes 2–3 manual steps across two screens:
1. `/admin/users` → Invite User (role CLIENT) → creates the account, **sends no email**.
2. Each project → Manage Clients dialog → link client → welcome email fires (only on
   the *first* link, references a single project name).

## Goal

Collapse this into one dedicated **"Invite Client"** action: enter an email, pick the
project(s), and the system creates the CLIENT account, links the projects, and sends a
single welcome email with a portal sign-in link.

## UI — `/admin/users`

New **"Invite Client"** button (Briefcase icon) in the User-management card header,
beside *Invite User* / *Add User*. Opens a dialog:

- **Email** (required)
- **Name** (optional — only so the email greets by name)
- **Projects** — multi-select checkbox list (reuse the Assign-Projects pattern),
  **≥1 required**
- Helper: "The client gets a welcome email with a sign-in link to their portal."

## Server action — `inviteClient({ email, name?, projectIds })`

In `src/actions/invitations.ts`, admin-gated (mirrors `sendInvitation`):

1. Validate email + non-empty `projectIds`.
2. Resolve the user by email:
   - none → create CLIENT account (`password: null`, `isActive: true`)
   - existing **CLIENT** → reuse (allows adding an existing client to more projects)
   - existing **non-CLIENT** → error
3. Link the user to all selected projects' `clientUsers` relation in one update.
4. Send **one** `ClientInviteEmail`: `projectName` slot = joined project label
   (e.g. "Acme SEO and Brand Co"), `portalUrl` = `/client-login?email=…`,
   `agencyName` = `AGENCY_NAME` env (default "Magnet Marketing").
5. `revalidatePath("/admin/users")` + each touched project path.

### Why a dedicated action (not loop `addProjectClient`)

`addProjectClient` fires its own welcome email gated on "first link ever" — looping it
would send one email per project and each would name only one project. The dedicated
action links directly and sends exactly one consolidated email. The existing
project-side Manage Clients flow is untouched.

## Email

Reuse `ClientInviteEmail` unchanged — pass a joined project label into `projectName`.

## Out of scope

Column-move triggers, per-invite custom copy, bulk CSV invite, template changes.
