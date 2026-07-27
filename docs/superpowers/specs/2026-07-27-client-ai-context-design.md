# Per-Client AI Context for Claude Code Skills — Design Spec

**Date:** 2026-07-27
**Status:** Draft for review
**Builds on:** [`2026-07-09-claude-code-skill-sidecar-design.md`](2026-07-09-claude-code-skill-sidecar-design.md) (the live `CLAUDE_CODE` skill mechanism + sidecar)
**Author:** Jom (paired with Claude)

---

## 1. Goal

When a team member runs a Claude Code skill (e.g. `gbp-post-writer`), let them **pick a client**, and have that client's curated context — brand voice, tone, requirements, key facts — automatically injected into the run. Store that context once, on the canonical client record, edited from the Clients page.

Plus a small IA rename that motivated this: the sidebar's client-level area stops being called "Analytics."

## 2. Decisions (locked in brainstorming)

- **Home:** a single freeform **markdown** field `aiContext` on **`ClientAccount`** — the canonical client identity (`schema.prisma:162`, *"single source of truth for client identity"*). Not the magnet analytics DB (keeps analytics decoupled), not the AI-Agents `Client`, not files on the sidecar.
- **Editing:** a dedicated **"AI Context" action** per client row on the Clients page → opens a **separate modal** with a markdown editor. **Not** added to the existing Client edit sheet.
- **Run scoping:** the Claude Code run panel picks a **`ClientAccount`** (same list as the Clients page). Add `SkillRun.clientAccountId` (nullable FK); relax `SkillRun.clientId` to nullable so a run can be scoped to a ClientAccount that has no AI-Agents `Client` (many don't — 97 clients, not all agent-linked).
- **Injection:** `executeClaudeCodeSkill` reads the run's `ClientAccount.aiContext` and **prepends it to the prompt** before calling the sidecar. Sidecar is unchanged and stays generic.
- **Format:** single freeform markdown (structure can come later if it gets messy).
- **IA rename:** sidebar group `ANALYTICS` → **`CLIENT MANAGEMENT`**; the `Dashboard` nav item → **`Analytics`**. (Group can't stay "Analytics" once the page is called Analytics.)

## 3. Architecture

```
Clients page row  ──"AI Context" action──▶ AiContextModal (markdown editor)
                                              │ updateClientAiContext(id, md)
                                              ▼
                                     ClientAccount.aiContext  (Prisma, MagnetOS DB)
                                              ▲ read at run time
Skill edit page ▶ SkillLiveRunPanel          │
   pick ClientAccount + inputs ──runSkill({skillId, clientAccountId, input})──▶ SkillRun (clientAccountId set)
                                              │  BullMQ → executeSkill → executeClaudeCodeSkill
                                              ▼
                        prompt = `${aiContext}\n\n---\n\n${fillTemplate(template, input)}`
                                              │  POST /run (unchanged)
                                              ▼
                                     Sidecar @ api.magnetos.io (generic, unaware of clients)
```

Five units, each independently testable: **(A)** schema, **(B)** context editor, **(C)** run scoping, **(D)** injection, **(E)** IA rename.

### 3.A Schema (Prisma)

- `ClientAccount.aiContext String? @db.Text` — the per-client markdown (`prisma/schema.prisma`, model at `:162-224`, near `notes` at `:211`).
- `SkillRun.clientAccountId String?` + relation to `ClientAccount` (`onDelete: SetNull`). **String** because `ClientAccount.id` is a cuid string, not an Int. (`SkillRun` model `:1408-1434`.)
- `SkillRun.clientId` → make **nullable** (`String?`). A run is scoped by *either* `clientId` (agent/test-triggered, existing) *or* `clientAccountId` (new client-scoped Claude Code runs).
- Migration `client_ai_context` — all additive/relaxing (add nullable column, add nullable FK, drop a NOT NULL). Non-destructive; safe on the prod-shared DB.

**Nullable-`clientId` ripple — touch points to audit (must tolerate null):** `src/actions/agents/skills.ts` (`runSkill`, `testRunSkill`, run listings), `src/actions/agents/clients.ts` (`getClients` token/cost aggregation by `clientId`), `src/lib/agents/skills/executor.ts` (reads `run.skill`/`run.agent`, not `clientId` — safe), any `SkillRun` include of `client`. Client-scoped runs simply won't roll up under an AI-Agents `Client`; they roll up under the `ClientAccount` instead.

### 3.B Context editor (Clients page)

- **Server actions** (`src/actions/clients.ts`, alongside `getClientAccount`/`updateClientAccount`):
  - `getClientAiContext(clientAccountId: string): Promise<{ aiContext: string | null }>`
  - `updateClientAiContext(clientAccountId: string, aiContext: string): Promise<{ ok: true } | { error }>` — `requireAdminOrManager()`, `revalidatePath('/analytics/clients')`. Add `aiContext` to the whitelist in `src/lib/clients/schema.ts` (`clientAccountPatchSchema`) OR a small dedicated schema.
- **UI:** in `src/components/analytics/clients/ClientsAdminView.tsx`, add an **"AI Context"** action to each row's Actions cell (button or menu item) that opens a new **`AiContextModal.tsx`** (`src/components/analytics/clients/`). Modal = markdown `<textarea>` (monospace) + Save + Cancel; loads via `getClientAiContext`, saves via `updateClientAiContext`. Optional "Pre-fill starter" button assembles a template from `businessName` / `website` / `services` / `notes` the row already has. This is **separate from `ClientEditSheet.tsx`** (untouched).

### 3.C Run scoping (pick a ClientAccount)

- `SkillLiveRunPanel.tsx` (`src/components/agents/`) currently lists AI-Agents Clients via `getClients()`. **Switch it to list `ClientAccount`s** via `listClientAccounts()` (`src/actions/clients.ts`) — the same set shown on the Clients page (`{ id, businessName }`).
- `runSkill` (`src/actions/agents/skills.ts`) gains an optional `clientAccountId` param. When present (client-scoped Claude Code runs), it creates the `SkillRun` with `clientAccountId` set and `clientId: null`. Existing callers (`AgentSkillsManager`, `testRunSkill`) keep passing `clientId` — unchanged.

### 3.D Injection

- `executeSkill` (`src/lib/agents/skills/executor.ts`) `findUniqueOrThrow` include gains `clientAccount: true`; `SkillRunWithRelations` type updates accordingly.
- `executeClaudeCodeSkill(run, input)` (`src/lib/agents/skills/sidecar.ts`): after `fillTemplate`, if `run.clientAccount?.aiContext` is non-empty, build:
  ```
  const prompt = ctx
    ? `# Client context\n\n${ctx}\n\n---\n\n${filled}`
    : filled
  ```
  where `ctx = run.clientAccount?.aiContext?.trim()`. Everything else (POST, SSE relay, broadcast) unchanged.
- **Optional (skill-side):** the `gbp-post-writer` `SKILL.md` gets one line — *"If a Client context section is provided, follow its voice/rules."* Not required (the model reads prepended context anyway); nice for reliability.

### 3.E IA rename

- Sidebar component (the one rendering the `ANALYTICS` group + `Dashboard`/`Clients`/`Billing` items — `src/components/shared/` sidebar). Rename the group label `ANALYTICS` → `CLIENT MANAGEMENT`; rename the `Dashboard` nav item label → `Analytics`. **Labels/hrefs only** — routes (`/analytics`, `/analytics/clients`, `/analytics/billing`) stay the same to avoid breaking links/bookmarks. Pure copy change.

## 4. Data flow (end to end)

1. Admin opens the Clients page, clicks a client's **AI Context** action, writes/edits markdown, saves → `ClientAccount.aiContext`.
2. Team member opens a `CLAUDE_CODE` skill's run panel, picks that **ClientAccount**, fills inputs, Run → `runSkill({ skillId, clientAccountId, input })` → `SkillRun{ clientAccountId, clientId: null }`.
3. Worker → `executeSkill` → `executeClaudeCodeSkill`: fills template, **prepends `aiContext`**, POSTs to the sidecar.
4. Sidecar runs `claude -p` (unaware of any of this), streams frames back → relayed live → `SkillRun` persisted.

## 5. Error handling

- **No `aiContext`** (null/empty) → run proceeds with just the filled template (no prefix). Non-fatal.
- **No `clientAccountId` on a Claude Code run** → the run panel requires selecting a client before Run is enabled (same as today's client gate).
- **`aiContext` very large** → prepended as-is; the sidecar's `RUN_TIMEOUT_MS` + the model context window are the natural bounds. (No truncation in v1; revisit if it bites.)

## 6. Testing

- **Unit:** `executeClaudeCodeSkill` prepends `aiContext` when present and omits the prefix when null (extend `src/lib/agents/skills/__tests__/sidecar.test.ts` — mock a `run.clientAccount`).
- **Unit:** `updateClientAiContext` validation + `getClientAiContext` round-trip (mock Prisma).
- **Unit:** `runSkill` sets `clientAccountId` + `clientId: null` when `clientAccountId` is passed.
- **Manual:** edit a client's AI context, run `gbp-post-writer` for that client, confirm the output reflects the voice/rules; verify light + dark mode of the modal.

## 7. Out of scope (v1)

- Structured/section-based context (single markdown box only).
- Consolidating the AI-Agents `Client` into `ClientAccount` (the deferred "Phase 5"); we keep them separate and route Claude Code runs off `ClientAccount`.
- Injecting `aiContext` into agent *chat* prompts (`prompt-builder.ts`) — this spec is Claude Code skills only. (Easy follow-up: it already assembles AI-Agents `Client` brand fields; ClientAccount context could join later.)
- Per-skill context overrides, versioning, or AI-assisted context authoring.
- Renaming routes/URLs (labels only).

## 8. Open questions

1. Confirm the sidebar component path for the rename (§3.E) during planning.
2. Should `updateClientAiContext` reuse `clientAccountPatchSchema` (add `aiContext`) or get its own tiny schema? (Lean: add to the existing patch schema — one source of truth.)
