# Basic Client Start Form Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the agency's public client form (`/start/<token>`) into a short one-page form built from platform-wide common questions plus each agency's own changes, and let agency staff and the team approve submissions in the portal.

**Architecture:** The common questions are a platform list of field keys picked from the onboarding catalog's always-included sections. Each agency stores a small JSON customisation (hidden, required, own questions, intro). A pure builder merges the two into one flat field list that the existing `StepFields` renderer shows. Approval goes through one agency-scoped helper that creates the client with `createClientRecord` and writes leftover answers into the Client Brain.

**Tech Stack:** Next.js 16 App Router (server actions), Prisma 7 + PostgreSQL, Zod, Jest, shadcn/ui + Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-15-basic-intake-and-team-agent-mcp-design.md` (Part 1, sections 4.1 to 4.6). Read it with this plan.

## Global Constraints

- Before any `npx prisma ...`, `npm test` or `npm run dev`: confirm `.env` has `DATABASE_URL` naming a `platform_*` database and `OUTBOUND_MODE=off`. If you can't confirm, stop and ask.
- Write `migration.sql` with the Write tool on a new file, never PowerShell `Set-Content`.
- The agency always comes from the link token (public) or the session (`portalAuth` / `requirePortalWrite`), never from a form body.
- `IntakeSubmission` stays in `PLATFORM_ONLY_MODELS`. Portal actions reach it only through the helpers in `src/lib/intake/submissions.ts`, each of which takes `agencyId` and puts it in every `where`.
- A submission id that is missing and one that belongs to another agency return the same result (`not_found`, shown as "Not found.").
- `companyName` and `businessEmail` are always on the form and always required.
- Limits: 15 custom questions; label 200 characters; option 80; help 300; intro 300; `select` has 2 to 12 options; answer 5,000 characters; all answers 40,000.
- Custom question types: `text`, `textarea`, `select`, `boolean` only.
- No "Magnet", "MagnetOS", platform name or `info@team.marketing` in anything the public form or the portal shows.
- UI works in light and dark mode with semantic tokens only (`docs/ui-patterns.md`).
- Nothing is emailed by this feature.
- Never commit unless Jom asked for commits in this run; when committing, stage named files only and end the message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A client posts an answer for a field the agency hid, or for another agency's custom id: the answer is dropped, the submission still saves.
2. An agency deletes or renames a custom question after clients answered it: old submissions still show the question text they were asked (the `questions` snapshot).
3. Two people press Approve on the same submission at once (agency staff and a team member): exactly one client is created; the other sees "Already reviewed."
4. `SystemSettings.intakeCommonFields` is empty (fresh database) or names a key the catalog no longer has: the form shows the default list; unknown keys are skipped; the two always-required fields are still there.
5. A stored `Agency.intakeForm` that no longer parses (hand-edited, older shape): the form renders as if the agency had no customisation, and the editor opens empty instead of crashing.

## File Structure

| File | Responsibility |
|---|---|
| `prisma/migrations/20261226000000_basic_intake/migration.sql` (create) | Four new columns |
| `prisma/schema.prisma` (modify) | Same four columns |
| `src/lib/intake/basic-form.ts` (create) | Types, zod schema for the agency customisation, pure form builder, loader |
| `src/lib/intake/answers.ts` (create) | Pure: validate posted answers against a form; split approved answers into client fields and Brain lines |
| `src/lib/intake/submissions.ts` (create) | Agency-scoped list, get, approve, reject |
| `src/lib/intake/form.ts`, `src/lib/intake/access-steps.ts` (delete at Task 3) | Replaced; delete only once nothing imports them |
| `src/actions/intake.ts` (modify) | `submitIntake` on the basic form; team approve/reject call the helper; team customisation and common-list actions |
| `src/actions/portal-intake.ts` (create) | Portal list, approve, reject, save customisation |
| `src/lib/agencies/settings-writes.ts` (modify) | `setIntakeFormConfig` |
| `src/lib/clients/brain.ts`, `src/lib/clients/brain-api.ts` (modify) | Brain source `intake`; optional `source` on the update helper |
| `src/components/intake/IntakeForm.tsx`, `src/app/start/[token]/page.tsx` (modify) | One-page form |
| `src/components/admin/agencies/IntakeFormEditor.tsx` (create) | Agency customisation editor |
| `src/components/admin/agencies/IntakeLinkCard.tsx`, `AgencyIntakeSection.tsx`, `IntakeQueueCard.tsx` (modify) | Drop offerings; queue for both hosts with answers and duplicate prompt |
| `src/components/admin/agencies/IntakeCommonFieldsCard.tsx` (create) | Team editor of the common list on `/admin/agencies` |

---

### Task 1: Columns

**Files:**
- Modify: `prisma/schema.prisma` (`SystemSettings` near L1131, `Agency` near L3102, `IntakeSubmission` near L3167)
- Create: `prisma/migrations/20261226000000_basic_intake/migration.sql`

**Interfaces:**
- Produces: `SystemSettings.intakeCommonFields String[] @default([])`; `Agency.intakeForm Json?`; `IntakeSubmission.questions Json?`; `IntakeSubmission.clientAccountId String?` (plain column, no relation, like `projectId`).

- [ ] **Step 1: Add the four fields to `schema.prisma`** exactly as named above. Leave `Agency.intakeOfferings` and `IntakeSubmission.services` / `projectId` in place.

- [ ] **Step 2: Write the migration** (Write tool, new file):

```sql
ALTER TABLE "SystemSettings" ADD COLUMN "intakeCommonFields" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Agency" ADD COLUMN "intakeForm" JSONB;
ALTER TABLE "IntakeSubmission" ADD COLUMN "questions" JSONB;
ALTER TABLE "IntakeSubmission" ADD COLUMN "clientAccountId" TEXT;
```

- [ ] **Step 3: Apply and generate.** After the env check in Global Constraints, run `npx prisma migrate dev` then `npx tsc --noEmit`. Expected: migration applied, no type errors.

- [ ] **Step 4: Commit** `feat(intake): columns for the basic start form`.

---

### Task 2: The form builder (pure)

**Files:**
- Create: `src/lib/intake/basic-form.ts`
- Test: `src/lib/intake/__tests__/basic-form.test.ts`

**Interfaces:**
- Consumes: `Catalog`, `FieldDef` from `@/lib/onboarding/catalog`; `loadCatalog` from `@/lib/onboarding/load-catalog`; `swapAccessEmail` from `@/lib/platform/access-email`.
- Produces:

```ts
export const DEFAULT_COMMON_FIELDS = ["companyName","clientName","businessEmail","businessPhone","website","businessAddress","serviceArea","businessDescription","primaryGoal"] as const;
export const ALWAYS_REQUIRED = ["companyName","businessEmail"] as const;
export const CUSTOM_TYPES = ["text","textarea","select","boolean"] as const;

export interface CustomQuestion { id: string; label: string; type: (typeof CUSTOM_TYPES)[number]; options?: string[]; required?: boolean; help?: string }
export interface AgencyIntakeForm { hidden: string[]; required: string[]; custom: CustomQuestion[]; intro?: string }
export const EMPTY_INTAKE_FORM: AgencyIntakeForm;            // { hidden: [], required: [], custom: [] }
export const agencyIntakeFormSchema: z.ZodType<AgencyIntakeForm>; // enforces every limit in Global Constraints; id matches /^c_[a-z0-9]{10}$/
export function parseAgencyIntakeForm(raw: unknown): AgencyIntakeForm; // never throws; bad data -> EMPTY_INTAKE_FORM

export interface BasicFormField extends FieldDef { custom: boolean }
export interface BasicForm { intro: string | null; fields: BasicFormField[] }

/** All fields of the catalog's always-included sections, in catalog order (file / grant-access types left out). */
export function commonCandidates(catalog: Catalog): FieldDef[];
export function buildBasicForm(catalog: Catalog, commonKeys: string[], agencyForm: AgencyIntakeForm): BasicForm;
/** Reads SystemSettings.intakeCommonFields + the catalog; agency.intakeForm is parsed here. */
export async function loadBasicIntakeForm(agency: { intakeForm: unknown }): Promise<BasicForm>;
```

`buildBasicForm` rules: start from `commonKeys`, or `DEFAULT_COMMON_FIELDS` when it is empty; skip keys not in `commonCandidates`; force-insert any missing `ALWAYS_REQUIRED` key at the front; drop `hidden` keys except `ALWAYS_REQUIRED`; `required` = catalog `required` OR in `agencyForm.required` OR in `ALWAYS_REQUIRED`; apply `swapAccessEmail` to each; then append custom questions as fields with `key = id`, `custom: true`. `businessEmail` is emitted with `type: "text"` as in the catalog (validation is in Task 3).

- [ ] **Step 1: Write the failing tests** (build a catalog with `buildCatalogFromConstants()` from `@/lib/onboarding/catalog`):

```ts
it("uses the default list when the platform list is empty", () => {
  const f = buildBasicForm(catalog, [], EMPTY_INTAKE_FORM);
  expect(f.fields.map((x) => x.key)).toEqual([...DEFAULT_COMMON_FIELDS]);
});
it("skips unknown keys and still has the two required fields", () => {
  const f = buildBasicForm(catalog, ["nope", "website"], EMPTY_INTAKE_FORM);
  expect(f.fields.map((x) => x.key)).toEqual(["companyName", "businessEmail", "website"]);
  expect(f.fields.filter((x) => x.required).map((x) => x.key)).toEqual(["companyName", "businessEmail"]);
});
it("hides optional fields but never the required two", () => {
  const f = buildBasicForm(catalog, [], { ...EMPTY_INTAKE_FORM, hidden: ["website", "companyName", "businessEmail"] });
  const keys = f.fields.map((x) => x.key);
  expect(keys).not.toContain("website");
  expect(keys).toEqual(expect.arrayContaining(["companyName", "businessEmail"]));
});
it("marks agency-required fields and appends custom questions", () => {
  const custom = [{ id: "c_abcdefghij", label: "How did you hear about us?", type: "select" as const, options: ["Google", "Friend"] }];
  const f = buildBasicForm(catalog, [], { hidden: [], required: ["businessPhone"], custom, intro: "Hi" });
  expect(f.fields.find((x) => x.key === "businessPhone")?.required).toBe(true);
  expect(f.fields.at(-1)).toMatchObject({ key: "c_abcdefghij", custom: true, type: "select" });
  expect(f.intro).toBe("Hi");
});
it("never offers file or grant-access fields as common candidates", () => {
  expect(commonCandidates(catalog).some((x) => x.type === "file" || x.type === "grant-access")).toBe(false);
});
it("reads bad stored data as no customisation", () => {
  expect(parseAgencyIntakeForm({ custom: "x" })).toEqual(EMPTY_INTAKE_FORM);
  expect(parseAgencyIntakeForm(null)).toEqual(EMPTY_INTAKE_FORM);
});
it("refuses a 16th question, a 1-option select and an unknown type", () => { /* three agencyIntakeFormSchema.safeParse(...).success === false */ });
```

- [ ] **Step 2: Run** `npx jest src/lib/intake/__tests__/basic-form.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `basic-form.ts`** to the interface above. `loadBasicIntakeForm` reads `prisma.systemSettings.findUnique({ where: { id: "singleton" }, select: { intakeCommonFields: true } })` (a missing row means `[]`).
- [ ] **Step 4: Run the test.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(intake): basic form builder`.

---

### Task 3: Public form and submit

**Files:**
- Create: `src/lib/intake/answers.ts`
- Modify: `src/actions/intake.ts` (`submitIntake`; remove `loadIntakeForm`), `src/components/intake/IntakeForm.tsx`, `src/app/start/[token]/page.tsx`, `src/lib/intake/links.ts` (make `findAgencyByIntakeToken` also select `intakeForm`)
- Delete: `src/lib/intake/form.ts`, `src/lib/intake/access-steps.ts` and their tests, once `grep -r "intake/form\"\|intake/access-steps" src` is empty (Task 4 removes the last importer, `AgencyIntakeSection`; if it still imports, delete in Task 4 instead)
- Test: `src/lib/intake/__tests__/answers.test.ts`, `src/actions/__tests__/intake.test.ts` (rewrite the submit cases)

**Interfaces:**
- Consumes: `BasicForm`, `loadBasicIntakeForm` (Task 2).
- Produces:

```ts
// answers.ts
export const MAX_ANSWER_CHARS = 5_000; export const MAX_TOTAL_CHARS = 40_000;
export function checkAnswers(form: BasicForm, raw: Record<string, unknown>):
  { ok: true; answers: Record<string, unknown> } | { ok: false; fieldErrors: Record<string, string> };
/** id + label of the form's custom questions, stored on the submission. */
export function questionSnapshot(form: BasicForm): { id: string; label: string }[];

// actions/intake.ts
export async function submitIntake(token: string, payload: { answers: Record<string, unknown>; website2?: string }): Promise<SubmitIntakeResult>; // result type unchanged
```

`checkAnswers` rules: keep only keys on the form; empty + required → `"Required"`; `JSON.stringify(v).length > 5000` → `"Too long"`; total over 40,000 → `_form: "Too long"`; `select` value not in `options` → `"Pick one of the options"`; `boolean` must be a boolean; `businessEmail` must match `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` → else `"Enter a valid email"`; strings are trimmed.

- [ ] **Step 1: Write failing tests for `checkAnswers`:** drops a key not on the form; `"Required"` for a missing `companyName`; `"Enter a valid email"` for `businessEmail: "x"`; `"Pick one of the options"` for a select value outside its options; a hidden field posted anyway is absent from `answers`; `questionSnapshot` returns only custom questions.
- [ ] **Step 2: Run** `npx jest src/lib/intake/__tests__/answers.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `answers.ts`.**
- [ ] **Step 4: Rewrite `submitIntake`.** Keep, in this order: token lookup (`invalid_link`), honeypot (returns `{ ok: true }`, stores nothing), rate limit (`rate_limited`), `loadBasicIntakeForm(agency)`, `checkAnswers`. Create the row with `businessName = answers.companyName`, `contactName = answers.clientName ?? null`, `contactEmail = lower-cased businessEmail`, `services: []`, `answers`, `questions: questionSnapshot(form)`. Then `recordIntakeSubmission`.
- [ ] **Step 5: Update `intake.test.ts`** (it mocks `@/lib/prisma`; replace the `@/lib/intake/form` mock with a `@/lib/intake/basic-form` mock returning a small form). Cases: honeypot stores nothing; unknown token → `invalid_link`; rate limited → no create; a valid post creates with `services: []` and the snapshot; a missing email returns `fieldErrors.businessEmail`.
- [ ] **Step 6: Make the page one form.** `page.tsx`: `const form = await loadBasicIntakeForm(agency)`; pass `fields={form.fields}` and `intro={form.intro}`; drop `offerings`, `initialGroups`, `accessSteps`. `IntakeForm` props become `{ token: string; brandName: string; intro: string | null; fields: BasicFormField[] }`: heading "Let's get you started", the intro line when set, one `StepFields` with `columns={2}`, the honeypot, a "Send" button, the existing thank-you state. Keep `min-h-dvh` and normal document scroll on the page wrapper (replace `h-screen overflow-auto`; mobile Safari hides the bottom otherwise).
- [ ] **Step 7: Run** `npx jest src/actions/__tests__/intake.test.ts src/lib/intake` and `npx tsc --noEmit`. Expected: PASS, no type errors. Also run the existing `src/app/r/__tests__/no-platform-brand.test.ts`-style check if `/start` has one (`grep -rl "start" src/app/**/__tests__`); keep it passing.
- [ ] **Step 8: Commit** `feat(intake): one-page start form on common and agency questions`.

---

### Task 4: Agency customisation (write path and editor)

**Files:**
- Modify: `src/lib/agencies/settings-writes.ts`, `src/actions/intake.ts`, `src/components/admin/agencies/IntakeLinkCard.tsx`, `src/components/admin/agencies/AgencyIntakeSection.tsx`, `src/actions/portal-agency-settings.ts` (remove `setPortalIntakeOfferings`)
- Create: `src/actions/portal-intake.ts`, `src/components/admin/agencies/IntakeFormEditor.tsx`
- Test: `src/lib/agencies/__tests__/intake-form-config.test.ts`, `src/actions/__tests__/portal-intake.test.ts`

**Interfaces:**
- Consumes: `agencyIntakeFormSchema`, `parseAgencyIntakeForm`, `commonCandidates`, `ALWAYS_REQUIRED` (Task 2); `requirePortalWrite`, `portalAuth`.
- Produces:

```ts
// settings-writes.ts
export type IntakeFormInput = { hidden: string[]; required: string[]; intro?: string;
  custom: { id?: string; label: string; type: string; options?: string[]; required?: boolean; help?: string }[] };
export async function setIntakeFormConfig(agencyId: string, input: IntakeFormInput): Promise<SettingsResult>;

// actions/portal-intake.ts ("use server")
export async function setPortalIntakeForm(input: IntakeFormInput): Promise<{ ok: true } | { ok: false; error: string }>;
// actions/intake.ts
export async function setAgencyIntakeForm(agencyId: string, input: IntakeFormInput): Promise<{ ok: true } | { ok: false; error: string }>; // team, same guard as rotateAgencyIntakeLink
```

`setIntakeFormConfig` rules: read the stored config; a custom entry keeps its `id` only when that id exists in the stored config, otherwise the server assigns `c_` + 10 random lowercase alphanumerics (`crypto.randomBytes`); strip `ALWAYS_REQUIRED` from `hidden`; drop `hidden` / `required` keys that are not common candidates; validate with `agencyIntakeFormSchema`; a failure returns `{ ok: false, error: <first zod message> }`; save to `Agency.intakeForm`; `revalidatePath("/portal/settings")` is done by the action, not the lib.

- [ ] **Step 1: Write failing tests** (`intake-form-config.test.ts`, prisma mocked as in `intake.test.ts`): a client-sent `id: "c_zzzzzzzzzz"` not in the stored config is replaced by a new id; an id that is stored is kept; `hidden: ["companyName"]` is saved without it; 16 questions → `ok: false`. `portal-intake.test.ts`: `setPortalIntakeForm` returns the guard's error and writes nothing when `requirePortalWrite` refuses; on success it passes `me.agencyId` (never an argument) to `setIntakeFormConfig`.
- [ ] **Step 2: Run both test files.** Expected: FAIL.
- [ ] **Step 3: Implement `setIntakeFormConfig` and the two actions.**
- [ ] **Step 4: Build `IntakeFormEditor`** (client component). Props: `{ host: "team" | "portal"; agencyId: string; readOnly: boolean; common: { key: string; label: string; locked: boolean; platformRequired: boolean }[]; initial: AgencyIntakeForm; previewUrl: string | null }`. Sections: "Common questions" (one row per field: Show switch, Required switch; locked rows show both on and disabled with the note "Always asked"); "Your questions" (add, edit in a dialog with label, type, options one per line for `select`, required, help; move up/down; delete with confirm); "Intro line"; explicit **Save** (calls `setPortalIntakeForm` or `setAgencyIntakeForm` by host; toast on error); **Preview form** opens `previewUrl` in a new tab when there is one. Read-only mode disables every control and hides Save.
- [ ] **Step 5: Wire it in.** `AgencyIntakeSection` loads `agency.intakeForm`, the catalog and `SystemSettings.intakeCommonFields`, computes `common` (the platform list resolved through `commonCandidates`; `locked` = in `ALWAYS_REQUIRED`), and renders `IntakeLinkCard` (remove its `options` / `selected` props and the offerings list) followed by `IntakeFormEditor`. Remove `setPortalIntakeOfferings`, `setAgencyIntakeOfferings` and `setIntakeOfferings` if nothing else imports them (grep first).
- [ ] **Step 6: Run** `npx jest src/lib/agencies/__tests__/intake-form-config.test.ts src/actions/__tests__/portal-intake.test.ts src/actions/__tests__/portal-write-guard.test.ts` and `npx tsc --noEmit`. Expected: PASS (the write-guard test picks up `portal-intake.ts` by its name).
- [ ] **Step 7: Commit** `feat(intake): agencies customise their start form`.

---

### Task 5: The team's common list

**Files:**
- Modify: `src/actions/intake.ts`, `src/app/(dashboard)/admin/agencies/page.tsx`
- Create: `src/components/admin/agencies/IntakeCommonFieldsCard.tsx`
- Test: `src/actions/__tests__/intake-common-fields.test.ts`

**Interfaces:**
- Produces: `export async function setIntakeCommonFields(keys: string[]): Promise<{ ok: true } | { ok: false; error: string }>` in `actions/intake.ts`. Guard: an active ADMIN or MANAGER read from the database (not MEMBER; copy the role check `teamMayConnectReportingLogin` uses). Keeps only keys in `commonCandidates(await loadCatalog())`, de-duplicated, order kept, with `ALWAYS_REQUIRED` forced in; upserts `SystemSettings` (`where: { id: "singleton" }`, `create: { id: "singleton", ... }`).

- [ ] **Step 1: Write failing tests:** a MEMBER gets `{ ok: false, error: "Forbidden" }` and nothing is written; an unknown key is dropped; `["website"]` is stored as `["companyName","businessEmail","website"]`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement the action.**
- [ ] **Step 4: Build `IntakeCommonFieldsCard`** (title "Start form: common questions", subtitle "Every agency's client form asks these. Agencies can hide the optional ones and add their own."): a tick and up/down per candidate field, the two locked ones ticked and disabled, **Save**. Render it on `/admin/agencies` beside the platform account cards, for ADMIN / MANAGER only (follow how that page gates its ADMIN-only cards).
- [ ] **Step 5: Run the test and `npx tsc --noEmit`.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(intake): team edits the common start-form questions`.

---

### Task 6: Agency-scoped submissions and approval

**Files:**
- Create: `src/lib/intake/submissions.ts`
- Modify: `src/lib/intake/answers.ts`, `src/lib/clients/brain.ts` (source enum L47-51 and L111: add `'intake'`), `src/lib/clients/brain-api.ts` (L223)
- Test: `src/lib/intake/__tests__/submissions.test.ts`, extend `answers.test.ts`

**Interfaces:**
- Consumes: `createClientRecord(parsed, { syncMagnet: false })` from `@/lib/clients/create`; `portalClientCreateSchema` from `@/lib/clients/portal-schema`; `normalizeDomain`, `normalizeName` from `@/lib/agency-workspace/match`; `loadCatalog`, `commonCandidates`.
- Produces:

```ts
// brain-api.ts: add `source?: "agent" | "intake"` to opts (default "agent")
export async function updateClientAiContextSections(clientAccountId: string, edits: BrainEdit[],
  opts?: { expectedUpdatedAt?: string; by?: string; source?: "agent" | "intake" }): Promise<AiContextView & { changed: string[] }>;

// answers.ts
export const START_FORM_SECTION = "Start form answers";
export function splitApprovedAnswers(answers: Record<string, unknown>, labels: Record<string, string>): {
  client: { businessName: string; contactName?: string; contactEmail?: string; phone?: string; website?: string; address?: string; serviceArea?: string };
  snapshot: string | null;   // businessDescription, for the Brain's businessSnapshot section
  lines: string[];           // "Label: answer" for every other answer
};

// submissions.ts
export interface SubmissionRow { id: string; status: "PENDING" | "APPROVED" | "REJECTED"; businessName: string; contactName: string | null;
  contactEmail: string | null; createdAt: string; clientAccountId: string | null; rejectReason: string | null;
  answers: { label: string; value: string }[] }
/** The duplicate rule below, exported because the team agent connection's create_client reuses it. */
export async function findDuplicateClient(agencyId: string, c: { website?: string | null; businessName: string }): Promise<{ clientAccountId: string; name: string } | null>;
export async function listSubmissions(agencyId: string, status?: "PENDING" | "APPROVED" | "REJECTED"): Promise<SubmissionRow[]>; // newest first, 50
export async function getSubmission(agencyId: string, id: string): Promise<SubmissionRow | null>;
export type ApproveResult =
  | { ok: true; clientAccountId: string }
  | { ok: false; error: "not_found" | "already_reviewed" }
  | { ok: false; duplicate: { clientAccountId: string; name: string } };
export async function approveSubmission(agencyId: string, id: string, actor: { userId: string; name: string }, opts?: { force?: boolean }): Promise<ApproveResult>;
export async function rejectSubmission(agencyId: string, id: string, actor: { userId: string }, reason: string):
  Promise<{ ok: true } | { ok: false; error: "not_found" | "already_reviewed" }>;
```

Rules:
- Field map: `companyName→businessName`, `clientName→contactName`, `businessEmail→contactEmail`, `businessPhone→phone`, `website→website`, `businessAddress→address`, `serviceArea→serviceArea`. `businessDescription` → `snapshot`. Everything else → `lines`, in form order; arrays joined with ", "; booleans as "Yes" / "No".
- `labels` for a submission = catalog labels of every catalog field (all sections, so old long-form answers get their labels too) + the row's `questions` snapshot; a key with no label uses the key itself.
- `approveSubmission` order: load the row with `where: { id, agencyId }` (none → `not_found`); not PENDING → `already_reviewed`; duplicate check unless `force` (below); claim with `updateMany({ where: { id, agencyId, status: "PENDING" }, data: { status: "APPROVED", reviewedById, reviewedAt } })` (count 0 → `already_reviewed`); build the client input and `portalClientCreateSchema.safeParse` it, and if an optional field fails validation, leave that field out and add its raw answer to `lines`; `createClientRecord({ ...parsed, agencyId }, { syncMagnet: false })`; set `clientAccountId` on the row; write the Brain with `updateClientAiContextSections(clientId, edits, { by: actor.name, source: "intake" })` where `edits` = `{ section: "businessSnapshot", mode: "append", content: snapshot }` when there is one, and `{ section: START_FORM_SECTION, mode: "replace", content: lines.join("\n") }` when there are lines (cut to the Brain schema's per-section limit in `clientBrainSchema`, ending with "…" when cut). If `createClientRecord` throws, set the row back to PENDING (clear reviewer fields) and rethrow. A Brain write failure is logged and does not undo the approval.
- Duplicate check: among this agency's clients only. With a website: a client whose `normalizeDomain(website)` equals the submission's. Without: a client whose `normalizeName(businessName)` equals the submission's. First match → `{ ok: false, duplicate }`. Never looks at other agencies.

- [ ] **Step 1: Write failing tests.** `answers.test.ts`: `splitApprovedAnswers` maps the seven fields, puts `businessDescription` in `snapshot`, renders `{ c_x: true, primaryGoal: "More calls" }` as `["Main goal…: More calls", "Has a website?: Yes"]`-style lines using the labels given. `submissions.test.ts` (prisma, `createClientRecord` and `updateClientAiContextSections` mocked):

```ts
it("returns not_found for another agency's id", async () => { /* findFirst resolves null for {id, agencyId:'B'} */ expect(await approveSubmission("B", "s1", actor)).toEqual({ ok: false, error: "not_found" }); expect(createClientRecord).not.toHaveBeenCalled(); });
it("creates the client in the submission's agency with syncMagnet false", async () => { /* expect(createClientRecord).toHaveBeenCalledWith(expect.objectContaining({ agencyId: "A", businessName: "Acme" }), { syncMagnet: false }) */ });
it("loses the race cleanly", async () => { /* updateMany resolves { count: 0 } -> { ok:false, error:"already_reviewed" }, no client */ });
it("stops on a same-agency duplicate and proceeds with force", async () => { /* ... */ });
it("does not look at other agencies for duplicates", async () => { /* the clientAccount.findMany where includes agencyId: "A" */ });
it("puts the row back to PENDING when client creation throws", async () => { /* ... */ });
it("stamps the Brain write as intake", async () => { /* opts toMatchObject({ source: "intake", by: actor.name }) */ });
it("list and reject always filter on agencyId", async () => { /* inspect the where passed to prisma */ });
```

- [ ] **Step 2: Run** `npx jest src/lib/intake`. Expected: FAIL.
- [ ] **Step 3: Implement** the Brain `source` change (pass it through to `stampBrainChanges`), `splitApprovedAnswers`, then `submissions.ts`.
- [ ] **Step 4: Run** `npx jest src/lib/intake src/lib/clients` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(intake): agency-scoped approval creates the client and fills the Brain`.

---

### Task 7: Approve and reject for agency staff and the team

**Files:**
- Modify: `src/actions/portal-intake.ts`, `src/actions/intake.ts` (`approveIntake`, `rejectIntake`), `src/components/admin/agencies/IntakeQueueCard.tsx`, `src/components/admin/agencies/AgencyIntakeSection.tsx`
- Test: extend `src/actions/__tests__/portal-intake.test.ts` and `src/actions/__tests__/intake.test.ts`

**Interfaces:**
- Consumes: Task 6's helpers; `agencyUserName(userId)` from `@/lib/auth` (L241).
- Produces:

```ts
// portal-intake.ts
export type PortalApproveResult = { ok: true; clientAccountId: string } | { ok: false; duplicate: { clientAccountId: string; name: string } } | { ok: false; error: string };
export async function listPortalIntake(): Promise<SubmissionRow[]>;                      // portalAuth(); add to PORTAL_READS in portal-write-guard.test.ts
export async function approvePortalIntake(id: string, force?: boolean): Promise<PortalApproveResult>;
export async function rejectPortalIntake(id: string, reason: string): Promise<{ ok: true } | { ok: false; error: string }>;
```

Rules: `agencyId` is always `me.agencyId`. Actor name: agency viewer → `agencyUserName(me.userId)` (fallback "Agency staff"); team viewer → the team member's email (the portal already shows any `by` containing "@" as "Platform team"). Error texts: `not_found` → "Not found."; `already_reviewed` → "Already reviewed." Reject reason trimmed to 500 characters. Both writes `revalidatePath("/portal/settings")` and `revalidatePath("/portal")`. The team actions `approveIntake(id)` / `rejectIntake(id, reason)` keep their signatures for existing callers but now: allow only ADMIN / MANAGER, read the row's `agencyId`, and call the same helpers; the `provisionProject`, `setProjectFormAnswers` and `queueClientDriveFolder` calls are removed (`createClientRecord` already runs `afterClientCreated`).

- [ ] **Step 1: Write failing tests:** `approvePortalIntake` refuses and calls nothing when `requirePortalWrite` fails (team MEMBER); passes `me.agencyId` and `force`; maps `not_found` to "Not found."; `approveIntake` no longer calls `provisionProject` (assert the mock module isn't imported or isn't called) and refuses a MEMBER.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement the actions.**
- [ ] **Step 4: Update the queue UI.** `IntakeQueueCard` props: `{ rows: SubmissionRow[]; host: "team" | "portal"; readOnly: boolean }`; it calls the portal actions for both hosts when rendered inside the portal (the team works in the portal, so use `approvePortalIntake` / `rejectPortalIntake` there and keep the team actions only for any non-portal caller). Each row expands to the full `answers` list. On a `duplicate` result show a confirm: "This looks like {name}. Approve anyway?" with "Open that client" (`/portal/clients/{id}`) and "Approve anyway" (`force: true`). Replace `prompt()` for the reject reason with a small dialog ("Reason (only your team sees it)"). Approved rows link to `/portal/clients/{clientAccountId}`. `AgencyIntakeSection` renders the queue for both hosts and feeds it from `listSubmissions(agencyId)`; remove the "team only for now" comment.
- [ ] **Step 5: Run** `npx jest src/actions/__tests__/portal-intake.test.ts src/actions/__tests__/intake.test.ts src/actions/__tests__/portal-write-guard.test.ts`, `npx tsc --noEmit`, `npm run lint`. Expected: PASS, clean.
- [ ] **Step 6: Commit** `feat(intake): agency staff and the team approve start-form submissions`.

---

### Task 8: Browser check and docs

**Files:**
- Modify: `.claude/rules/white-label.md` is near its size limit, so create `.claude/rules/start-form.md` with `paths:` frontmatter (`src/lib/intake/**`, `src/actions/intake.ts`, `src/actions/portal-intake.ts`, `src/components/intake/**`, `src/app/start/**`, `src/components/admin/agencies/Intake*.tsx`); add its row to the feature index in `CLAUDE.md`; `public/guide/index.html`.

- [ ] **Step 1: Run the app** (env check first) and check, in light and dark mode and at 375px wide: `/start/<token>` for two agencies with different customisations (one with a hidden field and a `select` question); submit one; in the portal as an agency user approve it, see the client with its Brain "Start form answers"; submit a second with the same website and see the duplicate prompt; as a team MEMBER viewer confirm the editor and queue are read-only; a rotated or unknown token shows "This link is no longer active."
- [ ] **Step 2: Write `start-form.md`:** the common list and where it is edited, the agency customisation shape and limits, the submit rules, the agency-scoped helper rule (why the model is platform-only), what approval does and doesn't do (no project, no services, no email), the duplicate rule.
- [ ] **Step 3: Update the user guide:** a topic "Client start form" for agencies (customise questions, share the link, approve a submission), a team note on the common list, and a "What changed" line; bump the header date.
- [ ] **Step 4: Run** `npm test`, `npx tsc --noEmit`, `npm run lint`. Expected: all pass.
- [ ] **Step 5: Commit** `docs: start form rules and guide`.
