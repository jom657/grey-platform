# Brain v2 Implementation Plan (agency agents, plan 1 of 5)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Client Brain fit for agents: structured lists, new sections, per-section history, an agency playbook, per-agent section profiles, a portal editor for agency staff, and drafting a Brain from the client's website.

**Architecture:** The Brain stays one JSON value on `ClientAccount.brain` (v1 values still parse; new writes say `version: 2`). Pure helpers in `src/lib/clients/brain.ts` grow the new fields; a new pure module `src/lib/agency-agents/brain-profile.ts` turns record facts + playbook + Brain into one agent's context. The agency playbook is a JSON column on `Agency`, read and written through a dedicated helper (Agency is platform-only in the tenant layer). Portal access goes through new actions on `tenantDb` that never return or overwrite the credentials field.

**Tech Stack:** Next.js 16 server actions, Prisma 7 (PostgreSQL), Zod, Jest, shadcn/ui + Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-08-agency-agents-design.md` (§5.8 Brain v2, §5.8.4 playbook, §5.8.6 fill from website, §5.8.8 portal editor). Roadmap: `docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md`.

## Global Constraints

- Work in a fresh worktree off `staging`. Don't run `npm test`, `npx prisma …` or `npm run dev` unless `.env` points at a `platform_*` database and sets `OUTBOUND_MODE=off`; if you can't confirm that, stop and ask.
- Never write `migration.sql` with PowerShell `Set-Content`; use the Write tool on a new file.
- Credentials are never returned to the portal, never sent to an agent, never in the `aiContext` mirror. The credentials field stays team-only.
- Portal code reaches the database only through `tenantDb(agencyId)` with `agencyId` from `portalAuth()` / `requirePortalWrite()`, never `@/lib/prisma`.
- Existing automations keep working: every v1 section key and `ALL_SECTION_KEYS` / `CORE_SECTION_KEYS` still resolve; v1 Brains parse unchanged.
- LLM calls go through the sidecar (`runSidecarPrompt`), never an API key, with a safe fallback (throw a readable error).
- UI works in light and dark mode with semantic tokens (`bg-card`, `text-foreground`, `border-border`); read `docs/ui-patterns.md` before UI work.
- Nothing agency-facing says "Magnet" or "MagnetOS".
- Commits: lowercase prefixes (`feat(brain): …`), stage specific files, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.

## Review Focus

1. **A v1 Brain saved before this change** (`version: 1`, no new fields) must load, render and save without losing any text; saving writes `version: 2`.
2. **Portal save after a team edit of credentials**: the portal never saw credentials, so its save must keep the stored credentials and `legacy` exactly, not blank them.
3. **Two people editing the same Brain**: the second save with a stale `expectedUpdatedAt` is refused with "This Brain changed. Reload to see the latest." instead of overwriting.
4. **Pasted list lines with junk** (blank lines, bullets, duplicates, a `|` with nothing after it, 300 entries): parsed lists are trimmed, deduped case-insensitively, capped, and never throw.
5. **Fill from website on a client with no website**, or a sidecar that is down or returns non-JSON: a readable error, nothing saved, existing Brain untouched.

---

### Task 1: Brain v2 fields and helpers

**Files:**
- Modify: `src/lib/clients/brain.ts`
- Test: `src/lib/clients/__tests__/brain.test.ts`

**Interfaces:**
- Produces:
  - `BRAIN_VERSION = 2`; `ClientBrain.version: 1 | 2`.
  - New bucket `marketing: { offers?: string; conversionGoals?: string; brandLook?: string; writingSamples?: string }` (optional on the type; `emptyBrain()` returns `marketing: {}`).
  - New lists: `serviceAreas?: string[]` (max 50, each ≤ 80 chars), `targetKeywords?: { keyword: string; url?: string }[]` (max 50), `priorityPages?: { url: string; purpose?: string }[]` (max 30), `competitorList?: { name: string; website?: string }[]` (max 20).
  - `sectionMeta?: Record<string, { at: string; by: string; source?: 'manual' | 'website' | 'agent'; needsReview?: boolean }>` keyed by section or list key.
  - `BRAIN_SECTIONS` gains four entries with `group: 'marketing'`: `offers` "Offers & promotions", `conversionGoals` "Conversion goals & CTAs", `brandLook` "Brand look", `writingSamples` "Writing samples". Group type becomes `'core' | 'extended' | 'marketing'`.
  - `BRAIN_LISTS = [{ key: 'serviceAreas', label: 'Service areas' }, { key: 'targetKeywords', label: 'Target keywords' }, { key: 'priorityPages', label: 'Priority pages' }, { key: 'competitorList', label: 'Competitors (list)' }] as const`; `type BrainListKey`.
  - `ALL_SECTION_KEYS` now = all fixed section keys + all list keys (13 + 4). `CORE_SECTION_KEYS` unchanged (5).
  - `renderBrainToMarkdown` and `renderBrainSections` render lists as `## <label>` + one bullet per entry (`keyword — url`, `url — purpose`, `name — website`), lists after sections, `serviceList` still travels with `services`.
  - `computeCompleteness` counts the 13 fixed sections + 4 lists (total 17).
  - `parsePairLines(text: string, max: number): { a: string; b?: string }[]` — one entry per line, split on the first `|`, trims, drops blanks and bullets/numbering, dedupes on `a` case-insensitively, caps at `max`.
  - `parseListLines(text: string, max: number): string[]` — same rules for single values (reuse `parseServiceLines`' splitting rules without the title-casing and length-as-sentence filter beyond 80 chars).

- [ ] **Step 1: Write failing tests** in `brain.test.ts`:
  - `parses a v1 brain unchanged` — `clientBrainSchema.safeParse(full())` succeeds and `renderBrainToMarkdown` output equals the pre-change output for `full()` (snapshot the string in the test).
  - `accepts version 2 with marketing and lists` — a v2 value with `marketing.offers`, `serviceAreas: ['Austin','Round Rock']`, `targetKeywords: [{ keyword: 'drain cleaning austin', url: 'https://x.test/drains' }]` parses.
  - `renders lists in markdown` — output contains `## Service areas\n\n- Austin\n- Round Rock` and `## Target keywords\n\n- drain cleaning austin — https://x.test/drains`.
  - `renderBrainSections renders a list by key` — `renderBrainSections(b, ['serviceAreas'])` equals `## Service areas\n\n- Austin\n- Round Rock`.
  - `never renders credentials by default` — a brain with `credentials: 'pw'` → `renderBrainToMarkdown` doesn't contain `pw`; `renderBrainSections(b, ALL_SECTION_KEYS)` doesn't either.
  - `completeness counts 17` — `computeCompleteness(emptyBrain()).total === 17`.
  - `CORE_SECTION_KEYS unchanged` — equals `['businessSnapshot','voiceTone','services','audience','dosDonts']`.
  - `parsePairLines` — `parsePairLines('- a | 1\n\nA|2\nb |\n3. c | d', 10)` equals `[{a:'a',b:'1'},{a:'b'},{a:'c',b:'d'}]`; 300 lines capped at `max`.
  - `rejects oversize lists` — 51 `serviceAreas` fails the schema.

- [ ] **Step 2: Run** `npx jest src/lib/clients/__tests__/brain.test.ts` — Expected: the new tests FAIL.

- [ ] **Step 3: Implement** the fields, schema (`version: z.union([z.literal(1), z.literal(2)])`), section and list metadata, renderers and parsers in `brain.ts`. `collectSections` iterates all three groups. Keep every existing export name.

- [ ] **Step 4: Run** `npx jest src/lib/clients/__tests__` — Expected: PASS (fix any existing test that asserted `total: 9` to 17).

- [ ] **Step 5: Run** `npx tsc --noEmit` — Expected: no errors (callers that switch on `group` now see `'marketing'`; update `ClientBrainSheet`, `AutomationSettingsPanel` and `brain-api.ts` types only as far as needed to compile).

- [ ] **Step 6: Commit** `feat(brain): v2 fields, marketing sections and structured lists`.

### Task 2: Section history and stale-write check

**Files:**
- Modify: `src/lib/clients/brain.ts`, `src/actions/clients.ts` (`getClientBrain`, `updateClientBrain`), `src/lib/clients/brain-api.ts` (`updateClientAiContextSections`)
- Test: `src/lib/clients/__tests__/brain.test.ts`, `src/lib/clients/__tests__/brain-api.test.ts`

**Interfaces:**
- Consumes: Task 1 types.
- Produces:
  - `stampBrainChanges(prev: ClientBrain, next: ClientBrain, by: string, at: string, source?: 'manual' | 'website' | 'agent'): ClientBrain` — returns `next` with `version: 2`, `updatedAt: at`, and `sectionMeta[key] = { at, by, source }` for every section/list whose value changed (unchanged keys keep their old meta; `needsReview` cleared on any manual change to that key).
  - `class BrainConflictError extends Error` with message `This Brain changed. Reload to see the latest.`
  - `updateClientBrain(id: string, brain: ClientBrain, expectedUpdatedAt?: string | null)` — when `expectedUpdatedAt` is given and differs from the stored `updatedAt`, returns `{ error: 'This Brain changed. Reload to see the latest.' }`. Stamps with the signed-in user's name. Keeps writing the `aiContext` mirror.
  - `getClientBrain` return gains nothing new (the brain already carries `updatedAt` and `sectionMeta`).

- [ ] **Step 1: Write failing tests:** `stampBrainChanges stamps only changed keys` (change `voiceTone` and `serviceAreas`; meta has exactly those two with `by`/`at`; `businessSnapshot` meta from `prev` kept); `stamping a v1 brain writes version 2 and keeps all text` (Review Focus 1); `stamp clears needsReview on manual change`; in `brain-api.test.ts`, `refuses a stale expectedUpdatedAt` already exists for MCP edits — add `MCP edits stamp source "agent" and by "API"` if the helper is wired there.
- [ ] **Step 2: Run** `npx jest src/lib/clients/__tests__/brain.test.ts src/lib/clients/__tests__/brain-api.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `stampBrainChanges` and `BrainConflictError` in `brain.ts`; call it from `updateClientBrain` (by = session user name) and `updateClientAiContextSections` (by = the API key owner's name, source `'agent'`).
- [ ] **Step 4: Run** the same tests — Expected: PASS.
- [ ] **Step 5: Commit** `feat(brain): per-section history and stale-write check`.

### Task 3: Agent brain profiles and record facts

**Files:**
- Create: `src/lib/agency-agents/brain-profile.ts`
- Test: `src/lib/agency-agents/__tests__/brain-profile.test.ts`

**Interfaces:**
- Consumes: Task 1 (`renderBrainSections`, `BRAIN_SECTIONS`, `BRAIN_LISTS`), Task 4's `AgencyPlaybook` type (import type only; define the type in Task 4's file and import it — implement Task 4's type first if working out of order).
- Produces:
  - `AGENT_KEYS = ['sonic', 'seo', 'content', 'ads'] as const`; `type AgentKey`.
  - `AGENT_LABELS: Record<AgentKey, string>` = `{ sonic: 'Sonic', seo: 'SEO', content: 'Content', ads: 'Ads' }`.
  - `AGENT_BRAIN_SECTIONS: Record<AgentKey, readonly string[]>` exactly:
    - sonic: `businessSnapshot, services, serviceAreas, brandLook, voiceTone, differentiators, priorityPages, dosDonts`
    - seo: `businessSnapshot, services, serviceAreas, targetKeywords, priorityPages, competitorList, dosDonts`
    - content: `businessSnapshot, services, voiceTone, writingSamples, audience, offers, dosDonts`
    - ads: `services, serviceAreas, offers, conversionGoals, audience, competitorList, dosDonts`
  - `type ClientFacts = { businessName: string; website: string | null; phone: string | null; address: string | null; serviceArea: string | null }`.
  - `renderClientFacts(f: ClientFacts): string` — `## Client facts` + one line per non-empty field (`Business:`, `Website:`, `Phone:`, `Address:`, `Service area:`).
  - `buildAgentContext(input: { agentKey: AgentKey; facts: ClientFacts; brain: unknown; playbook: AgencyPlaybook | null }): string` — facts, then `## Agency playbook` (rendered playbook, if any), then the agent's Brain sections. Invalid/missing brain → facts + playbook only. Never credentials.
  - `missingForAgent(brain: unknown, agentKey: AgentKey): { key: string; label: string }[]` — the agent's sections/lists that are empty, in profile order.

- [ ] **Step 1: Write failing tests:** `seo context includes keywords and not voice` (brain with `voiceTone` and `targetKeywords` → seo context contains `## Target keywords`, not `## Voice & tone`); `facts come from the record` (facts render; a `businessSnapshot` mentioning another phone doesn't replace the record's phone line); `never includes credentials`; `missingForAgent lists empty profile keys in order` (empty brain, `ads` → labels start `Services & offers`, `Service areas`, `Offers & promotions`); `invalid brain falls back to facts`.
- [ ] **Step 2: Run** `npx jest src/lib/agency-agents/__tests__/brain-profile.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** in `brain-profile.ts` (pure, no Prisma import).
- [ ] **Step 4: Run** the test — Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): per-agent brain profiles`.

### Task 4: Agency playbook (storage, team editor)

**Files:**
- Modify: `prisma/schema.prisma` (`Agency.agentPlaybook Json?`)
- Create: `prisma/migrations/<timestamp>_agency_agent_playbook/migration.sql` (Write tool), `src/lib/agencies/playbook.ts`, `src/actions/agency-playbook.ts`, `src/components/admin/agencies/AgencyPlaybookCard.tsx`
- Modify: the team agency page Settings view to render `AgencyPlaybookCard` (find where `?view=settings` renders in `src/components/admin/agencies/AgencyDetail.tsx`; that file has unrelated uncommitted edits on another branch, so this happens in the fresh worktree)
- Test: `src/lib/agencies/__tests__/playbook.test.ts`

**Interfaces:**
- Produces:
  - `type AgencyPlaybook = { voice?: string; rules?: string; deliverableFormat?: string; neverDo?: string; updatedAt?: string; updatedBy?: string }`; `agencyPlaybookSchema` (each text ≤ 4000 chars).
  - `renderPlaybook(p: AgencyPlaybook | null): string` — `### House voice`, `### Rules`, `### Deliverable format`, `### Never do`, empties skipped; `''` when nothing is filled.
  - `readAgencyPlaybook(agencyId: string): Promise<AgencyPlaybook | null>` and `saveAgencyPlaybook(agencyId: string, input: unknown, by: string): Promise<AgencyPlaybook>` (validates, stamps `updatedAt`/`updatedBy`). These are the dedicated helpers (Agency is platform-only); portal callers pass `agencyId` from `portalAuth()` only.
  - Team actions `getAgencyPlaybook(agencyId)` / `updateAgencyPlaybook(agencyId, input)` guarded by `requireAdminOrManager()`.

- [ ] **Step 1: Write failing tests:** `renderPlaybook skips empties`; `renderPlaybook returns empty string for null`; `schema rejects 4001-char rules`.
- [ ] **Step 2: Run** `npx jest src/lib/agencies/__tests__/playbook.test.ts` — Expected: FAIL.
- [ ] **Step 3: Add the column and migration** (`ALTER TABLE "Agency" ADD COLUMN "agentPlaybook" JSONB;`), then `npx prisma migrate dev` against `platform_dev` (only after confirming `.env`), and `npx prisma generate`.
- [ ] **Step 4: Implement** `playbook.ts`, the team actions, and `AgencyPlaybookCard` (four textareas, Save, "Updated by X on date"; light/dark tokens).
- [ ] **Step 5: Run** the test and `npx tsc --noEmit` — Expected: PASS, no errors.
- [ ] **Step 6: Verify in the browser:** team agency page → Settings shows the card; save, reload, text persists; check light and dark.
- [ ] **Step 7: Commit** `feat(agents): agency playbook`.

### Task 5: Portal Brain access (actions + visibility)

**Files:**
- Create: `src/actions/portal-brain.ts`
- Modify: `src/components/analytics/clients/clients-page-config.ts` (remove `"brain"` from `PORTAL_HIDDEN_FEATURES`)
- Test: `src/actions/__tests__/portal-brain.test.ts` (mock `portalAuth` / `requirePortalWrite` / `tenantDb` the way existing portal action tests do; find one with `grep -rl "requirePortalWrite" src/**/__tests__`)

**Interfaces:**
- Consumes: Task 1 schema, Task 2 `stampBrainChanges`.
- Produces:
  - `getPortalClientBrain(clientAccountId: string): Promise<{ brain: ClientBrain }>` — ownership through `tenantDb(agencyId).clientAccount.findFirst`; returns the brain **with `credentials` removed** (and `legacy` kept read-only). Another agency's id → `Error('Forbidden')`.
  - `updatePortalClientBrain(clientAccountId: string, brain: ClientBrain, expectedUpdatedAt: string | null): Promise<{ ok: true } | { error: string }>` — `requirePortalWrite()`; ignores any `credentials` / `legacy` in the input and keeps the stored ones; stale `expectedUpdatedAt` → the conflict message; stamps `by` = the agency user's name; writes the `aiContext` mirror; `revalidatePath('/portal/clients/' + id)`.

- [ ] **Step 1: Write failing tests:** `returns brain without credentials`; `refuses another agency's client` (`Forbidden`); `keeps stored credentials and legacy on save` (input omits them → stored values unchanged; input includes `credentials: 'x'` → still unchanged); `refuses stale expectedUpdatedAt`; `preview (read-only) cannot save` (`requirePortalWrite` returns `{ ok: false }` → error, no write).
- [ ] **Step 2: Run** `npx jest src/actions/__tests__/portal-brain.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `portal-brain.ts` and the visibility change.
- [ ] **Step 4: Run** the test — Expected: PASS.
- [ ] **Step 5: Commit** `feat(portal): agencies read and edit their clients' Brain`.

### Task 6: Brain editor v2 (team + portal) and the Setup card

**Files:**
- Modify: `src/components/analytics/clients/ClientBrainSheet.tsx`, `src/components/analytics/clients/ClientsTable.tsx` / `ClientsAdminView.tsx` (pass `host` to the sheet)
- Create: `src/components/agency-workspace/ClientBrainCard.tsx`
- Modify: `src/app/(portal)/portal/clients/[clientId]/page.tsx` (Setup tab: render `ClientBrainCard` near `ClientGoalsCard`) and the team client page's Setup tab (`/admin/agencies/[agencyId]/clients/[clientId]`)

**Interfaces:**
- Consumes: Tasks 1–3, 5.
- Produces:
  - `ClientBrainSheet` prop `host: 'team' | 'portal'` (default `'team'`). Portal: loads/saves with `getPortalClientBrain` / `updatePortalClientBrain`, hides the Credentials field; team: unchanged actions plus `expectedUpdatedAt`.
  - Sections grouped Core / Extended / Marketing; list editors as textareas parsed on save: Service areas (one per line, `parseListLines(…, 50)`), Target keywords (`keyword | page URL`, `parsePairLines(…, 50)`), Priority pages (`URL | purpose`, 30), Competitors (`name | website`, 20). Under each section: "Updated by {by} on {date}" from `sectionMeta`; a "Check this — drafted from website" badge when `needsReview`.
  - `ClientBrainCard({ host, clientAccountId, businessName, brain })` — completeness bar, per-agent "missing" chips from `missingForAgent` (one row per agent, label from `AGENT_LABELS`), **Edit Brain** opens the sheet.

- [ ] **Step 1: Implement** the sheet changes and the card (no unit test: UI; logic lives in Tasks 1–3).
- [ ] **Step 2: Run** `npx tsc --noEmit` and `npm run lint` — Expected: clean.
- [ ] **Step 3: Verify in the browser** (`npm run dev`, only after confirming `.env`): as an agency user (portal) open a client → Setup → Edit Brain; fill a keyword line `drain cleaning | https://x.test/drains`, save, reload, it persists; Credentials field absent; team view still shows Credentials; a second tab with stale data gets the conflict message. Check light and dark.
- [ ] **Step 4: Commit** `feat(brain): v2 editor for team and agencies, Setup card`.

### Task 7: Fill from website (one client, reviewed before saving)

**Files:**
- Create: `src/lib/clients/brain-fill.ts`
- Modify: `src/actions/clients.ts` (team action), `src/actions/portal-brain.ts` (portal action), `ClientBrainSheet.tsx` (button)
- Test: `src/lib/clients/__tests__/brain-fill.test.ts`

**Interfaces:**
- Consumes: Task 1 schema; `runSidecarPrompt`, `sidecarConfigured` (`src/lib/agents/skills/sidecar*.ts`); `withScheme` as used in `service-list.ts`.
- Produces:
  - `type BrainDraft = Partial<Pick<ClientBrain, 'core' | 'extended' | 'marketing' | 'serviceAreas' | 'targetKeywords' | 'priorityPages' | 'competitorList' | 'serviceList'>>`.
  - `buildFillPrompt(c: { businessName: string; website: string; serviceArea: string | null }): string` — tells Claude to read the website (and the business's Google Business Profile if findable) and return ONLY JSON in the draft shape; never invent names, numbers, guarantees, URLs or awards; `""`/omit where unknown. Reuse the section descriptions from `BRAIN_SECTIONS[].prompt`.
  - `parseFillResult(out: string): BrainDraft | null` — tolerant of code fences; validates against the schema's pieces; drops invalid entries; null when nothing usable.
  - `mergeDraft(brain: ClientBrain, draft: BrainDraft, opts: { emptyOnly: boolean }): ClientBrain`.
  - `draftBrainFromWebsite(clientAccountId: string): Promise<BrainDraft>` — throws `Add the client's website first.` without a website, `The Claude Code sidecar isn't set up.` without the sidecar, `Couldn't draft from the website. Fill it in by hand.` on unusable output. `skillName: 'brain-fill'`. Saves nothing.
  - Team action `draftClientBrainFromWebsite(id)` (ADMIN/MANAGER) and portal action `draftPortalClientBrainFromWebsite(id)` (`requirePortalWrite` + ownership) return `{ draft } | { error }`.
  - Sheet button **Fill from website** merges the draft into the unsaved editor (empty sections only by default, a checkbox "Replace filled sections too") and marks those keys `needsReview` locally; staff press Save as usual.

- [ ] **Step 1: Write failing tests:** `parseFillResult reads fenced JSON`; `parseFillResult drops invalid list entries` (a `targetKeywords` item without `keyword`); `parseFillResult returns null for prose`; `mergeDraft emptyOnly keeps filled sections`; `mergeDraft replace overwrites`; `draftBrainFromWebsite throws without a website` (mock prisma row with `website: null`); `draftBrainFromWebsite throws on sidecar error` (mock `runSidecarPrompt` rejecting) and leaves the stored brain untouched (no `update` call).
- [ ] **Step 2: Run** `npx jest src/lib/clients/__tests__/brain-fill.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `brain-fill.ts`, the two actions, and the sheet button.
- [ ] **Step 4: Run** the test and `npx tsc --noEmit` — Expected: PASS, clean.
- [ ] **Step 5: Commit** `feat(brain): draft a Brain from the client's website`.

### Task 8: Fill many Brains at once (empty sections only, flagged for review)

**Files:**
- Modify: `src/lib/clients/brain-fill.ts`, `src/actions/clients.ts`, `src/actions/portal-brain.ts`, `src/components/analytics/clients/ClientsAdminView.tsx` (bulk action on selected rows, both hosts)
- Test: `src/lib/clients/__tests__/brain-fill.test.ts`

**Interfaces:**
- Consumes: Task 7.
- Produces:
  - `fillBrainsFromWebsite(clientAccountIds: string[], by: string): Promise<{ filled: string[]; skipped: { id: string; reason: string }[] }>` — sequential (one sidecar call at a time), max 25 ids per call, `mergeDraft(…, { emptyOnly: true })`, saves with `stampBrainChanges(…, source: 'website')` and sets `needsReview: true` on every key it filled; never touches filled sections or credentials.
  - Team action `fillClientBrainsFromWebsite(ids)` and portal action `fillPortalClientBrainsFromWebsite(ids)` (portal filters `ids` through `tenantDb` first; foreign ids are skipped with reason `Not your client`).
  - Bulk action label **Draft Brains from websites**; result toast "Drafted N Brains. Check the sections marked for review."

- [ ] **Step 1: Write failing tests:** `bulk fill only fills empty sections and flags needsReview`; `bulk fill skips clients without a website with a reason`; `bulk fill caps at 25`; `portal bulk skips another agency's client` (in `portal-brain.test.ts`).
- [ ] **Step 2: Run** the two test files — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Verify in the browser:** select two clients in the portal Clients table → Draft Brains from websites → open one → drafted sections show the review badge; saving clears it.
- [ ] **Step 6: Commit** `feat(brain): draft Brains for many clients at once`.

### Task 9: MCP brain tools and docs follow v2

**Files:**
- Modify: `src/lib/clients/brain-api.ts` (read view and edits include `marketing` sections and lists; list edits take lines and parse with Task 1 parsers), `src/app/api/mcp/route.ts` tool descriptions for `get_client_ai_context` / `update_client_ai_context` only if their text lists sections
- Modify docs: `.claude/rules/external-api-mcp.md` (AI Context tools paragraph), `.claude/rules/agency-workspace.md` (Brain in portal mode no longer hidden; Setup has the Brain card), `docs/superpowers/specs/2026-12-08-agency-agents-design.md` §5.8 status line
- Test: `src/lib/clients/__tests__/brain-api.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces: `AiContextView.sections[].group` includes `'marketing'`; `AiContextView.lists: { key: BrainListKey; label: string; items: string[] }[]` (pairs rendered as `a — b`); `BrainEdit.section` accepts list keys/labels (`replace` = parse lines, `append` = parse and add, deduped).

- [ ] **Step 1: Write failing tests:** `view includes marketing sections and lists`; `append to targetKeywords parses "kw | url" lines and dedupes`; `credentials never in view` (existing test still passes).
- [ ] **Step 2: Run** `npx jest src/lib/clients/__tests__/brain-api.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** and update the docs.
- [ ] **Step 4: Run** `npx jest src/lib/clients src/lib/agency-agents src/lib/agencies src/actions/__tests__/portal-brain.test.ts`, `npx tsc --noEmit`, `npm run lint` — Expected: all PASS / clean.
- [ ] **Step 5: Commit** `feat(brain): MCP AI Context tools read and edit v2; docs`.
