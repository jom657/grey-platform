# Dynamic Onboarding — Plan 3: Delete semantics & retired-answered rendering

> **For agentic workers:** implement task-by-task; each ends green (tsc + jest + build).

**Goal:** Make catalog deletes safe and honest — count impact before deleting,
hard-purge when nothing references a row, retire (soft-delete) when data does,
and render retired-but-answered forms/questions read-only wherever a client
already has a value. Grandfather completed clients when questions are added.

**Spec:** `docs/superpowers/specs/2026-07-30-dynamic-onboarding-builder-design.md`
(§ "Data-handling rules").

## Global constraints

- Shared dev/prod Postgres (`145.79.0.25`) — **no schema migration in this plan.**
  `ClientService` needs no `retiredAt`: retiring an Offering def already keeps
  holds intact as billing history. Retired rows use the existing `retiredAt`.
- Keys are immutable; renames never orphan. Only delete + type-change touch data.
- Answers live in `OnboardingStepState.answers` (a JSON **string**, keyed by
  `fieldKey`), one row per `(onboardingId, stepKey)` where `stepKey` = form key.
- Never commit without being asked. Trailer: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.

---

## Stage 3A — Impact-aware delete (purge vs retire + counts)

Replace the current unconditional `retire*` actions with impact-aware `delete*`
actions, and replace the `window.confirm` delete flow with a dialog that shows
the real counts and the outcome.

**Files**
- Create `src/lib/onboarding/builder-delete.ts` — pure `deleteMode(count)` +
  pure `countAnswered(rows, fieldKey?)`; DB impact getters + delete executors.
- Create `src/lib/onboarding/__tests__/builder-delete.test.ts`.
- Modify `src/actions/onboarding-builder.ts` — export `getQuestionImpact` /
  `getFormImpact` / `getOfferingImpact` / `getGroupImpact` and impact-aware
  `deleteQuestion` / `deleteForm` / `deleteOffering` / `deleteGroup`
  (drop the old `retire*`).
- Create `src/components/admin/onboarding/DeleteImpactDialog.tsx`.
- Modify `ServicesTab.tsx` + `FormsTab.tsx` — trash → DeleteImpactDialog.

**Decision table (from spec):**
| Row | reference count | outcome |
|---|---|---|
| Question | answers with a value for its `key` under its form's `stepKey` | 0 → purge row; >0 → `retiredAt` |
| Form | onboarding rows with ≥1 stored value under its `stepKey` | 0 → purge form + its questions + OfferingSection links; >0 → retire |
| Offering | `ClientService` where `code=group.key AND packageKey=offering.key` | 0 → purge offering + links + its `ServicePackageConfig`; >0 → retire |
| Group | `ClientService` where `code=group.key` (any offering) | 0 → purge group + offerings + links + configs; >0 → retire |

**Steps**
- [ ] Pure `deleteMode(count) = count === 0 ? "purge" : "retire"`; pure
  `countAnswered(rows: {answers: string|null}[], fieldKey?)` counts rows whose
  parsed JSON has a truthy value (for `fieldKey` if given, else any key). Test both.
- [ ] DB getters returning `{ mode, holds?, answers?, label }` for the confirm.
- [ ] Delete executors follow the table (transaction per purge).
- [ ] DeleteImpactDialog: loads impact on open, renders "will retire (N clients
  answered — kept read-only)" vs "will permanently delete (nothing uses it)",
  confirm runs the delete.
- [ ] Wire both tabs; `tsc` + `jest` + `build` green.

---

## Stage 3B — Retired-but-answered read-only rendering

**Files**
- Modify `src/lib/onboarding/load-catalog.ts` — `loadCatalog({ includeRetired })`
  (or a sibling `loadCatalogWithRetired`) so retired sections/questions load by key.
- Modify `src/lib/onboarding/catalog.ts` — NEW pure
  `resolveRetiredAnsweredSteps(activeCatalog, retiredCatalog, selections, storedAnswerKeys)`
  returning retired forms/questions that have a stored value, to render read-only.
- Modify `src/components/onboarding/OnboardingWizard.tsx` + the server loader that
  feeds it — append a read-only "Previously answered" section for retired-answered
  fields (in their original section if still active, else a trailing section).
- Modify `src/components/project/project-forms-tab.tsx` — same read-only surface.
- Tests: `resolveRetiredAnsweredSteps` against a synthetic catalog + answer set.

(Exact wiring pinned by the render-surface investigation before coding.)

---

## Stage 3C — Retired-service plan display + grandfathering verification

**Files**
- Plan / "Your plan" card that lists held `ClientService` rows — when an
  offering key resolves to a retired (or missing) catalog def, label it
  "Retired service" instead of dropping it.
- Grandfathering: confirm adding a question does not re-open a completed
  client's onboarding (completion is terminal; only in-progress wizards resolve
  live). Add a note/test asserting the behavior; no re-nudge.
