# Client Brain — Unified, Structured, Selective Client AI Context — Design Spec

**Date:** 2026-08-15
**Status:** Draft for review
**Author:** Jom (paired with Claude)
**Builds on:**
- [`2026-07-27-client-ai-context-design.md`](2026-07-27-client-ai-context-design.md) (the freeform `aiContext` blob this replaces)
- [`2026-07-09-claude-code-skill-sidecar-design.md`](2026-07-09-claude-code-skill-sidecar-design.md) (sidecar run path that consumes the context)
- [`2026-08-01-automations-ui-design.md`](2026-08-01-automations-ui-design.md) (the Automations that will consume selective context)

---

## 1. Why (the problem)

Every AI deliverable Magnet produces — reports, GBP posts, review replies, forum
engagement — is only as good as the per-client context feeding it. Today that context is:

1. **Scattered / fragmented** — split across two disconnected client records
   (`ClientAccount` and the AI-Agents `Client`) and four stores (`aiContext` blob, KB/RAG,
   voice library, memories). There is **no FK linking the two records** today.
2. **Empty / inconsistent** — most of the ~97 clients have a thin or blank `aiContext`;
   populating it is a manual chore that gets skipped.
3. **Unstructured** — `aiContext` is one freeform markdown box, so shape varies per client
   and output quality is a coin flip.
4. **Doesn't reach the work efficiently** — the sidecar/automation runs read the **whole**
   `aiContext` blob every time (e.g. Forum Mentions loads all of it though it needs a slice);
   the richer RAG/voice infra only feeds agent *chat*, not the sidecar deliverables.

**North star:** one canonical, structured, mostly-auto-populated **Client Brain** that is
**simple and fast for everyday users but detailed for admins**, and that injects **only the
relevant slice** into each run.

This is the **Phase 0 foundation** under the broader capacity-scaling initiative
(`project_capacity_scaling` memory: sequence A Monthly Reports → C Reputation → B Content).
The Brain must be solid before any Delivery Automation is built on it.

---

## 2. Decisions locked during brainstorming

| # | Question | Decision |
|---|----------|----------|
| 1 | Which scaling lever | **Capacity/margin** — AI absorbs recurring delivery so clients-per-head climbs. Brain is the prerequisite. |
| 2 | Merge the two client records? | **No — bridge, don't merge.** Add a 1:1 FK; keep both tables. The destructive "Phase 5" merge stays deferred. |
| 3 | Where does the Brain live (storage)? | **On `ClientAccount`** (canonical, all 97 clients, already read by the sidecar). |
| 4 | Where is the Brain *authored*? | **Client Management → Clients** (the simple surface the team already uses). **Never** the heavy AI-Agents module. |
| 5 | AI-Agents → Client module | **Untouched.** No changes to its screens/functions. It stays available for future use and *reads* the same Brain via the bridge. |
| 6 | Structure | **Sectioned** (Core + Extended), replacing the one blob. Addressable so injection can be selective. |
| 7 | Injection | **Selective.** Default = Core sections only. Each automation/skill can declare a *context profile* (which sections + whether RAG). Fixes the "loads the whole blob" waste. |
| 8 | Advanced (RAG + profiles) | **Its own standalone page, ADMIN-only, hidden from everyone else.** Not the Client page, not the agents module. |
| 9 | Tier 1 ↔ Tier 2 | Tier 1 shows a **read-only summary** of Tier 2's config + a friendly **note & link** to set up advanced data. |
| 10 | UX bar | **Very user-friendly, plain-language instructions in both tiers, fully responsive**, light + dark verified. Non-tech users must not be overwhelmed. |

---

## 3. Architecture overview

```
┌─────────────────────────── Client Management → Clients ───────────────────────────┐
│ TIER 1  (ADMIN/MANAGER — the simple, guided surface everyone uses)                 │
│  • Guided Brain sections (Core + Extended), plain-language prompts                  │
│  • AI "Build from website"  •  "Paste anything, I'll organize it"  •  completeness  │
│  • Advanced-data summary card (read-only) + note + link ──────────────┐            │
└───────────────────────────────────────────────────────────────────────┼───────────┘
                                                                         │
                    ┌────────────────────────────────────────────────────▼───────────┐
                    │ TIER 2  (ADMIN-only, standalone page /client-brain/[id]/advanced)│
                    │  • Per-client RAG documents (upload/status/remove)               │
                    │  • Context profiles: which sections + RAG each automation pulls   │
                    └──────────────────────────────┬───────────────────────────────────┘
                                                   │ reuses (does NOT modify agents UI)
        ClientAccount.brain (JSON sections)  ◀─────┘
        Client.clientAccountId (NEW 1:1 FK) ──▶ AI-Agents Client (KB/RAG tables, chat) — untouched UI
                    │
                    ▼
        buildClientContext(clientAccountId, profile)  ── ONE injection path ──▶
                    ├─ sidecar / Claude Code automation runs  (was: whole aiContext blob)
                    └─ agent chat prompt-builder              (single source of truth)
```

Five independently-testable units, sequenced as sub-phases (§9).

---

## 4. Data model

### 4.1 `ClientAccount.brain` — the structured Brain

Add a JSON column holding typed sections (validated by Zod on write; rendered to markdown at
injection). JSON (not discrete columns) so sections can evolve without migrations and
completeness scoring is trivial.

```prisma
model ClientAccount {
  // ...existing...
  aiContext String? @db.Text   // DEPRECATED — content migrated into `brain`; kept for backcompat, no longer read
  brain     Json?              // structured Client Brain (see shape below)
}
```

**`brain` shape (TypeScript, the write contract):**
```ts
type ClientBrain = {
  version: 1
  core: {
    businessSnapshot?: string   // what they do, service area, website
    voiceTone?: string          // how they sound; words to use / avoid
    services?: string           // what they sell
    audience?: string           // who their customers are
    dosDonts?: string           // forbidden topics, hard rules
  }
  extended: {
    differentiators?: string    // USPs, guarantees, proof/testimonials
    competitors?: string        // names + positioning
    reportingPrefs?: string     // cadence, contacts, KPIs they care about
    keyLinks?: string           // GBP, socials, brand assets
  }
  updatedAt?: string            // ISO; stamped on save
  sourceHints?: string[]        // provenance for AI-authored drafts (e.g. "website", "notes")
}
```
RAG (the 10th "Reference library" item) is **not** a `brain` field — it lives in the reused
KB tables (§4.3) and is surfaced/managed in Tier 2.

### 4.2 `Client.clientAccountId` — the bridge (1:1)

```prisma
model Client {
  // ...existing...
  clientAccountId String?        @unique
  clientAccount   ClientAccount? @relation("ClientAccountBridge", fields: [clientAccountId], references: [id], onDelete: SetNull)
}
model ClientAccount {
  // ...existing...
  agentClient Client? @relation("ClientAccountBridge")
}
```
Additive + nullable → safe on the shared prod DB. `onDelete: SetNull` so deleting either side
never cascades.

### 4.3 RAG — reuse, don't rebuild

Per-client reference docs reuse the **existing** `KnowledgeDocument` / `KnowledgeChunk`
pipeline (chunker + embeddings + pgvector), attached to the **linked agents `Client`** (which
the bridge guarantees exists — §5). Tier 2 gets a **new UI** over these tables; the agents
module's own KB screens are **not touched**. Single source of truth: a doc added in Tier 2
also appears in the agents module (same rows), by design.

### 4.4 Context profiles — selective injection

A profile says *which Brain sections + whether RAG* a run should receive. Default (no profile)
= **Core sections only, no RAG**. Stored on the `Automation` (the run owner for scheduled
delivery work); a null profile falls back to the default.

```prisma
model Automation {
  // ...existing...
  contextProfile Json?   // { sections: string[]; useRag: boolean; ragTopK?: number } | null
}
```
For ad-hoc skill runs (not automations), the default applies unless a profile is passed at
call time. No per-skill column in v1 (YAGNI — automations are the volume path).

---

## 5. The bridge backfill (unify — Phase 0.0)

A **one-time, idempotent reconcile** (script + a guarded server action), then a
forward-going hook.

**Reconcile (match-or-create, carefully — no duplicates):** for each `ClientAccount` with no
linked `Client`, find its agents `Client` by, in order:
1. shared project — `ClientProjectLink.project.clientAccountId == account.id`
2. `Client.ghlLocationId == account.ghlLocationId` (both non-null)
3. normalized `contactEmail` match
4. normalized `businessName` / `name` match

First confident single match → link it. No match → **create** a minimal `Client`
(`name = businessName`, `clientAccountId` set) so every account exists in both places. Log
ambiguous multi-matches for manual resolution rather than guessing.

**Forward hook:** creating a `ClientAccount` auto-creates + links a `Client`. (Creating a
`Client` directly, e.g. in the agents module, may link to an existing account by the same
matcher but never force-creates an account — keeps the agents module behavior unchanged.)

**Named risks:**
- Creating a `Client` writes only the row — the built-in Client Assistant agent is
  **lazy-created** on first use (`getOrCreateAssistant` in `src/actions/agents/assistant.ts`),
  *not* at `Client.create`. So backfilling ~97 accounts creates ~97 cheap rows, **not** 97
  agent workspaces. Note the created count in the run log regardless.
- Creating a `Client` requires a **unique `slug`** — the backfill must generate one from
  `businessName` and de-collide (append a short suffix on clash).
- The matcher must prefer *link* over *create*; dry-run mode first (report matches, create
  nothing) so we eyeball before committing.

---

## 6. Injection — `buildClientContext` (Phase 0.3)

One helper replaces the ad-hoc "prepend the whole blob":

```ts
buildClientContext(clientAccountId, profile?): Promise<string>
// 1. load ClientAccount.brain
// 2. pick sections: profile.sections ?? DEFAULT_CORE_SECTIONS
// 3. render selected sections → markdown block
// 4. if profile.useRag: retrieve top-K KnowledgeChunks (via linked Client) for the run's
//    query text, append a "Reference excerpts" block
// 5. return the assembled context string (empty string if brain is empty → run proceeds)
```

- **Sidecar path** (`executeClaudeCodeSkill`, `src/lib/agents/skills/sidecar.ts`): replace the
  `run.clientAccount?.aiContext` prepend with `buildClientContext(clientAccountId, profile)`,
  where `profile` comes from the run's `Automation.contextProfile` (or default). This is the
  concrete fix for "Forum Mentions loads the whole blob."
- **Agent chat** (`prompt-builder.ts`): join the same Brain block in alongside its existing
  assembly, resolving `ClientAccount` via the bridge. (Kept minimal — chat still works if the
  bridge is null.)

---

## 7. UI

### 7.1 Tier 1 — the Brain (Client Management → Clients, ADMIN/MANAGER)

Replaces the cramped `AiContextModal`. A **dedicated Brain surface** on the client (tab or
full-height sheet — decided in planning), built for non-tech users:

- **Guided sections** grouped Core / Extended. Each field: a short plain-language label +
  one-line helper prompt (e.g. *"How does this client sound? Formal, casual, punchy?"*).
  Everything optional; nothing blocks.
- **AI "Build from website"** — one button drafts every section from signals already on
  hand: `website` (crawl), GBP/`reviewLink`, `services`, `serviceArea`, `notes`, magnet row.
  Human reviews/edits. (Phase 0.2.)
- **"Paste anything, I'll organize it"** — a box that turns a dump into structured sections;
  preserves the fast path the team likes today.
- **Completeness meter** — quiet indicator of filled sections; a nudge, not a nag.
- **Advanced-data summary card** — read-only: *"📄 3 reference documents · Context profile:
  Core + Reporting"*. Empty-state reads as an invite. Carries the **note + link**:
  *"Need to add reference documents or fine-tune what the AI uses per automation? → Set up
  advanced data."* → routes to Tier 2. Non-admins see the summary read-only with no link.

### 7.2 Tier 2 — Advanced setup (standalone, ADMIN-only)

New route (e.g. `/client-brain/[clientAccountId]/advanced` — finalize in planning), **hidden
from non-admins** (not just disabled). Not on the Client page; not in the agents module.

- Top-of-page instructional copy: what this page is for, and that Tier 1 is all most work
  needs.
- **Reference documents (RAG):** upload / see processing status / remove — over the reused KB
  pipeline (§4.3). Mirrors the granular `EXTRACTING/CHUNKING/EMBEDDING/STORING` status the
  agents KB already exposes.
- **Context profiles:** per automation, choose which Brain sections + toggle RAG (+ optional
  top-K). Shows the effective default (Core-only) when unset.
- Every change reflects into Tier 1's summary card.

### 7.3 Cross-cutting UX

- Plain-language helper text in **both** tiers; sensible empty states everywhere.
- **Fully responsive** — guided form collapses to one column on mobile; cards stack; no
  horizontal overflow.
- **Light + dark** verified in-browser before "done" (design bar: no `rgba` whites, theme
  tokens only).

---

## 8. Server actions

`src/actions/client-brain.ts` (new), `requireAdminOrManager()` for Tier 1 reads/writes,
`requireAdmin()` for Tier 2:

- `getClientBrain(clientAccountId)` → `{ brain, completeness, advancedSummary }`
- `updateClientBrain(clientAccountId, brain)` — Zod-validated, stamps `updatedAt`,
  `revalidatePath`
- `authorBrainFromSources(clientAccountId)` — Phase 0.2; runs the draft-from-signals pass,
  returns a proposed `brain` (not auto-saved — human confirms)
- `organizePastedContext(clientAccountId, raw)` — turns a paste dump into sections
- **Tier 2 (ADMIN):** `listClientRagDocs`, `uploadClientRagDoc`, `removeClientRagDoc`,
  `getAutomationContextProfile`, `setAutomationContextProfile`
- Bridge: `reconcileClientBridges({ dryRun })` (Phase 0.0, admin/script)

---

## 9. Build sequence (each sub-phase → its own implementation plan)

- **0.0 — Bridge & backfill.** `Client.clientAccountId` FK, reconcile (dry-run first),
  forward hook. Ships invisibly; nothing user-facing changes yet.
- **0.1 — Structured Brain + Tier 1 editor.** `brain` column, migrate `aiContext` → `brain`,
  guided sections UI, paste-to-organize, completeness meter, advanced-summary card (link may
  be inert until 0.4). *Stop reading `aiContext`; read `brain`.*
- **0.2 — AI authoring.** "Build from website" draft pass.
- **0.3 — Selective injection.** `buildClientContext` + `Automation.contextProfile`; repoint
  sidecar + chat off it. Forum Mentions switches to Core-only.
- **0.4 — Tier 2 advanced page.** RAG management (reused pipeline) + context-profile editor,
  ADMIN-only.

0.0 and 0.1 are the backbone; 0.2–0.4 layer on. Order is safe — each phase is additive and
independently shippable.

---

## 10. Testing

Jest (matching existing suites) + manual browser verify:

- **Bridge:** reconcile links a match, creates on no-match, never double-creates on a second
  run (idempotent), dry-run creates nothing.
- **Brain:** `updateClientBrain` Zod validation (rejects bad shape); `aiContext → brain`
  migration mapping; completeness computed from filled sections.
- **Injection:** `buildClientContext` returns Core-only by default; honors a profile's
  sections + RAG; returns `""` for an empty brain (run still proceeds); sidecar prepends the
  built context instead of the raw blob.
- **Selective:** an automation with `contextProfile = {sections:[core...],useRag:false}`
  yields a smaller context than the old whole-blob (assert absence of Extended sections).
- **Tier 2:** RAG upload creates a `KnowledgeDocument` on the linked `Client`; profile
  set/get round-trips; page 403s for non-admins.
- **UI:** Tier 1 + Tier 2 in light **and** dark, mobile + desktop; no auto-start dev server
  (user runs `npm run dev`).

---

## 11. Out of scope (v1)

- Merging the two client tables (the deferred destructive "Phase 5").
- Any change to the AI-Agents → Client module's screens/functions.
- Per-skill (non-automation) stored context profiles; versioning/history of the Brain;
  multi-language Brains.
- Semantic auto-selection of sections (profiles are explicit, not inferred).
- Memory (`AgentMemory`) rework — stays as-is on the agents `Client`; may fold into
  `buildClientContext` as a later follow-up.

---

## 12. Open questions (resolve in planning)

1. Tier 1 form factor: a **tab** on the client vs a **full-height right sheet**?
2. Tier 2 exact route + whether it's reachable only via the Tier 1 link or also a (hidden)
   admin nav entry.
3. `aiContext` migration: auto-map the whole blob into `core.businessSnapshot`, or drop it
   unparsed into a "legacy notes" holding field for the human to redistribute?
4. "Build from website" crawler: reuse an existing extractor/fetch path, or a thin new
   fetch + HTML-strip (like the skill `url` input handling)?
