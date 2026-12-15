---
paths:
  - "src/lib/intake/**"
  - "src/actions/intake.ts"
  - "src/actions/portal-intake.ts"
  - "src/components/intake/**"
  - "src/app/start/**"
  - "src/components/admin/agencies/Intake*.tsx"
  - "src/components/admin/agencies/AgencyIntakeSection.tsx"
---

# Client start form (`/start/[token]`)

Design: `docs/superpowers/specs/2026-12-15-basic-intake-and-team-agent-mcp-design.md` Part 1. One short public page per agency, no login, no service picker, no access steps. A submission is a request: staff approve it and that creates the client. Replaced the old long, offering-based form (old PENDING rows still approve; see below).

## Questions

- **Common list** (platform): `SystemSettings.intakeCommonFields`, an ordered list of catalog field keys; empty or unset = `DEFAULT_COMMON_FIELDS` (`companyName`, `clientName`, `businessEmail`, `businessPhone`, `website`, `businessAddress`, `serviceArea`, `businessDescription`, `primaryGoal`). Candidates are the fields of the catalog's always-included sections (`commonCandidates`; `file` and `grant-access` types left out); unknown keys are skipped when the form is built. Edited by a team ADMIN / MANAGER (a MEMBER is refused) on `/admin/agencies`, card "Start form: common questions" (`IntakeCommonFieldsCard`, tick + reorder), through `setIntakeCommonFields` in `src/actions/intake.ts`, which keeps only candidate keys and always adds `ALWAYS_REQUIRED`.
- `companyName` and `businessEmail` (`ALWAYS_REQUIRED`) are always on the form and always required, whatever the list or an agency says. Labels, help and type come from the catalog (`swapAccessEmail` still applies).
- **Agency customisation**: `Agency.intakeForm` JSON `{ hidden: string[], required: string[], custom: CustomQuestion[], intro? }` (`agencyIntakeFormSchema` in `src/lib/intake/basic-form.ts`). `hidden` and `required` are common keys; the always-asked ones can't be hidden. Custom question types: `text`, `textarea`, `select` (2 to 12 options, 80 characters each), `boolean`. Limits: 15 custom questions, label 200, help 300, intro 300. Custom ids are `c_` + 10 lowercase letters or digits, issued by the server, never reused, so old answers stay attached after an edit. Stored data that fails the schema reads as no customisation (`parseAgencyIntakeForm` never throws).
- `buildBasicForm(catalog, commonKeys, agencyForm)` is the one place the form is composed: common keys (missing always-required ones put first), minus hidden, with `required` = catalog required or agency required or always, then the custom questions. `loadBasicIntakeForm(agency)` reads settings + catalog. The public page, `submitIntake` and the editor all go through it.
- **Writes**: `setIntakeFormConfig(agencyId, input)` in `src/lib/agencies/settings-writes.ts` (shared by the portal and the team): replaces ids the server didn't issue, drops keys that aren't common candidates, refuses hiding an always-asked question, validates with the schema. Portal: `setPortalIntakeForm` (`requirePortalWrite()`; the agency comes from the session). Team: `setAgencyIntakeForm(agencyId, ...)` and `rotateAgencyIntakeLink`, which check `teamUserId` (ADMIN, MANAGER or MEMBER); the editor is read-only for a MEMBER only in the UI, so the server does not refuse a MEMBER there (the portal actions do).
- `Agency.intakeOfferings` is ignored by the form (column kept). No services picker; services are set on the client afterwards.

## Submitting (`submitIntake(token, { answers, website2 })`)

Agency from the link token (`findAgencyByIntakeToken`), never the body; unknown or rotated token = `invalid_link` and the page says "This link is no longer active." Honeypot `website2` (bots get "ok", nothing kept); per-link + per-IP rate limit (`src/lib/intake/rate-limit.ts`; IP = right-most `X-Forwarded-For`). `checkAnswers(form, raw)` keeps only keys on this agency's form, trims, enforces required, 5,000 characters per answer, 40,000 total, select must be one of its options, boolean must be boolean, `businessEmail` must look like an email. Field errors come back per key. The row stores `answers` (common by catalog key, custom under their `c_` id), `questions` (snapshot of custom `{id, label}` at submit time, so a later edit or delete doesn't orphan answers), `services: []`, `businessName` / `contactName` / `contactEmail` (lowercased) from the answers.

## Review and approval

- `IntakeSubmission` is in `PLATFORM_ONLY_MODELS` (a pending submission has no client, project or chat). Portal code reaches it only through the agency-scoped helpers in `src/lib/intake/submissions.ts` (`listSubmissions`, `getSubmission`, `approveSubmission`, `rejectSubmission`, `findDuplicateClient`), and every query there carries `agencyId` in its `where`. Never add a query on the model that doesn't. Another agency's id and a missing id both read "Not found" (`intakeErrorText`).
- **Who may approve or reject**: agency staff (OWNER and STAFF) and a team ADMIN / MANAGER working in that agency, through `approvePortalIntake` / `rejectPortalIntake` (`src/actions/portal-intake.ts`, `requirePortalWrite()`). A team MEMBER viewer sees the queue and the editor read-only. The older team actions `approveIntake` / `rejectIntake` in `src/actions/intake.ts` (ADMIN / MANAGER via `teamReviewer`, agency looked up from the row) call the same helpers: one approval path. The reviewer name in Brain history is the staff member's name, or the team member's email.
- **UI**: `AgencyIntakeSection` (portal Settings, tab Intake form, and the team's agency page) renders `IntakeLinkCard` (create, copy once, "Make a new link"), `IntakeFormEditor` ("Start form questions": Show / Required switches per common question, "Your questions" add / edit / reorder / delete, "Intro line", Save, "Preview form"), and `IntakeQueueCard` ("Start form submissions", Approve / Reject, "Recently reviewed" last 10, reject reason max 500 characters, "Possible duplicate" dialog).
- **What approval does** (`approveSubmission`): claims the row with a conditional update PENDING to APPROVED (two people can't both approve; any later failure puts it back to PENDING), creates the client with `createClientRecord({ ...fields, agencyId }, { syncMagnet: false })` (the same path as the portal's Add client, so the Drive folder follows), stores `clientAccountId`, then writes the Brain: `businessDescription` is appended to `businessSnapshot`; every other answer that has no client field, `primaryGoal` and custom questions included, goes into the custom Brain section "Start form answers" (`START_FORM_SECTION`) as `Question: answer` lines, stamped source `intake`, cut to `SECTION_MAX_CHARS`. A Brain failure is logged and doesn't undo the client. Mapped client fields: `CLIENT_FIELD_MAP` in `answers.ts` (business name, contact name and email, phone, website, address, service area). An optional field that fails the client schema is left off and its answer goes to the Brain lines instead.
- **What approval does not do**: no project, no boards, no services (`provisionProject` is no longer called; a project is made like any portal client's), no email to anyone, no copy of the goal into `ClientGoals` (that text shows on the client's report and staff should word it).
- **Duplicate rule** (`findDuplicateClient`, exported because the team agent connection's create_client reuses it): within the same agency only, every client status (a cancelled one still counts); matches on the normalised website domain when there is one, else on the normalised business name. A hit returns `{ duplicate }` and nothing is claimed; the dialog offers "Open that client" or "Approve anyway" (`force: true`).
- Answers are jsonb and lose key order, so display and Brain lines follow the form order rebuilt from the catalog plus the row's `questions` snapshot (`orderedAnswerKeys`). Old long-form PENDING rows approve the same way: missing basic keys come from the row's columns, their service answers land in "Start form answers" with catalog labels, and their `services` are not applied.

## Rules for changes

- Public actions take the token, never an agency or client id from the form.
- Nothing on the page or in the queue says Magnet or the platform name; the header is the agency's brand (`brandForAgency`), never the house agency's.
- New question types need the schema, `checkAnswers`, `IntakeForm` and the editor changed together.
- Tests: `src/lib/intake/__tests__/` (`basic-form`, `answers`, `submissions` with cross-agency cases); the actions' tests are `intake.test.ts`, `portal-intake.test.ts` and `intake-common-fields.test.ts`.
