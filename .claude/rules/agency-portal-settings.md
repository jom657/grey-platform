---
paths:
  - "src/app/(portal)/portal/settings/**"
  - "src/app/(portal)/portal/accounts/**"
  - "src/lib/portal/settings-tabs.ts"
  - "src/components/portal/settings/**"
  - "src/components/portal/ReconnectLoginsNotice.tsx"
  - "src/components/admin/agencies/AgencyFeatures.tsx"
  - "src/actions/portal-agency-settings.ts"
  - "src/actions/portal-agency-accounts.ts"
  - "src/actions/portal-agency-users.ts"
  - "src/lib/agencies/invites.ts"
  - "src/lib/agencies/settings-writes.ts"
  - "src/lib/agencies/portal-settings-data.ts"
  - "src/lib/agencies/connect-actor.ts"
  - "src/lib/agencies/open-agency.ts"
  - "src/lib/agencies/features.ts"
  - "src/lib/email-templates/agency-invite.tsx"
  - "src/app/join/**"
  - "src/app/api/integrations/google/connect/**"
  - "src/app/api/integrations/meta/agency/connect/**"
---

# Agency portal settings

Split out of `.claude/rules/agency-workspace.md` (portal navigation and the rest of the workspace live there). Spec `docs/superpowers/specs/2026-12-09-agency-workspace-tools-design.md`; plan `docs/superpowers/plans/2026-12-09-agency-workspace-foundation.md`.

- **Settings (`/portal/settings?tab=`):** tabs General, Connected accounts, Team, Playbook, Intake form, Features (`src/lib/portal/settings-tabs.ts`: `pickSettingsTab`, `settingsTabHref(tab, focus?)`); each tab loads only its data. A team ADMIN / MANAGER gets the team cards (internal name, Delete, feature switches, `AgencyHeader` + team accounts card); an agency user (OWNER and STAFF alike) gets the portal view (`host: "portal"`) through `src/actions/portal-agency-settings.ts` (brand fields, playbook, start-form link and questions; writes in `src/lib/agencies/settings-writes.ts`, shared with the team) and `loadPortalAgencySettings` (no internal name, kind, errors or spend); a team MEMBER gets the portal view read-only. Features (`?tab=features`; called "Plan & features" until 2026-12-11, but no plan was ever designed: billing/plans are a spec non-goal) is read-only for agencies (portal mode, `AgencyFeatures host="portal"`; On/Off pills instead of switches): it lists no tool whose module is hidden platform-wide (`visibleTools(enabledModuleKeys())`, `src/lib/platform/modules.ts`: Photos, Video editor, Vault while off), and an agency viewer doesn't see the "Agency can press Run now" rows (spec §6.4; a read-only team MEMBER does); off = "Contact your account manager to add this"; on but missing its login = the reason + a Connect link to its accounts row. Layout: one group per kind (Tools, Automations, AI agents; a group with nothing in it, e.g. no automations, is hidden), each a two-column list of icon rows whose icon tile and name dim when off; "Agency can press Run now" and the per-agent switches sit in a tinted sub-panel under their parent's description. Start-form submissions (approve/reject) are reviewed by agency staff and by a team ADMIN / MANAGER working in that agency, through the portal (a team MEMBER sees them read-only); see `.claude/rules/start-form.md`. A MEMBER opening an old `/admin/agencies/...` link lands on Accounts or Settings like anyone (`openAgency` doesn't reroute by role; the pages render read-only for a MEMBER). `/portal/accounts` redirects to `/portal/settings?tab=accounts`, keeping every query key except `tab`.
- **Team tab / invites:** `AgencyInvite` (`PLATFORM_ONLY_MODELS`, migration `20261221010000_agency_invites`, `src/lib/agencies/invites.ts`): 7 days, single use, sha256 hash stored, link shown once, resend cancels the old one. `claimAgencyInvite` marks the invite used and activates its user in one transaction; if the activation updates no row it throws inside the transaction (rolled back, the invite stays usable) and returns null. `/join/[token]` (allowed by the agency fence) signs the person in with the `agency-invite` credentials provider (`authorizeAgencyInvite`: active AGENCY user of the invite's agency). Actions `src/actions/portal-agency-users.ts` (list, invite, email, resend, cancel, remove, make owner; ownership via `findAgencyUser` / `agencyOwnsInvite`). **Owner (2026-12-11):** an invite makes the person OWNER when the agency has no owner that is active or invited with an open link, else STAFF; **Make owner** (`setAgencyOwner`, Serializable) hands it to an active or invited person and makes everyone else STAFF; removing the owner sets them STAFF. OWNER and STAFF still have the same rights; the owner is what Health's "Owner invited" step reads. The Team table has a Role column. **Email invite** sends team mail from the grey sender, refused while email is off or there is no sender ("Copy the link and send it yourself"), so the copied link is the main path for now.
- **Run now:** keys `run:gbp`, `run:lsa`, `run:content`, `run:seo-fixes`, `run:map-grids` (`RUN_NOW_PERMISSIONS`), off by default (not in `DEFAULT_AGENCY_FEATURES`), switched per tool by the team ("Agency can press Run now" under each tool on the agency's features). `portalMayRunNow(me, tool)`: team viewers always may; an agency user needs the key (refusal `RUN_NOW_REFUSED`, "Ask your account manager to run this."). Every portal tool page has Run now (see `agency-tool-pages.md`: agency users once per client per tool per 24 h via `takeAgencyRunNow` / `PortalRunNow`; map grids keeps its own per-grid limit via `runPortalMapGridNow`). **Saving features (`setAgencyFeatures`):** submitted keys are kept when known (tools, run keys, `automation:<key>` with an `Automation` row); a stored `automation:*` key with no `Automation` row (the editor can't show it) survives every save, so a save never drops automation keys set by migrations such as `20261221000000_magnet_regular_agency`.
- **Connected accounts (Task 11):** agencies connect their own logins. See `white-label.md` ("Agencies connect their own accounts"). The Clients page shows "Your <service> login needs reconnecting" per own login that is BROKEN or needs a new sign-in (`loadBrokenOwnLogins`, `ReconnectLoginsNotice`; LSA portal left out for agency users), linking to `settingsTabHref("accounts", service)`.
