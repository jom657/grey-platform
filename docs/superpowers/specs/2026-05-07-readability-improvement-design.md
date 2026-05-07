# Readability Improvement — Design Spec

**Date:** 2026-05-07
**Status:** Approved

---

## Context

Users (primarily 30+) are struggling to read text across the app in both dark and light modes. Two compounding issues:

1. **Low contrast** — `--muted-foreground` in dark mode is `oklch(0.70)` on a card surface of `oklch(0.155)`, yielding a 3.4:1 contrast ratio, below the WCAG AA minimum of 4.5:1. Every secondary text element (task descriptions, metadata, table labels, column headers) uses this token.

2. **Color family blending** — background, card surfaces, and text all share the same blue-navy hue family (`hue ~230–248`). Nothing separates visually; the layers bleed into each other.

3. **Opacity stacking** — components and `docs/ui-patterns.md` prescribe `text-muted-foreground/70` for microcopy, compounding the contrast problem to ~2.4:1.

4. **Light mode surface collapse** — `--background` (`oklch(0.99 0 0)`) and `--card` (`oklch(1 0 0)`) are visually identical; cards don't float off the canvas at all.

**Approach:** Option B — Surface Separation + Token Lift. Raise muted-foreground luminance, reduce chroma on foreground text, lift card surfaces, nudge font-size baseline up 1px. The navy aesthetic is preserved; only readability layers are adjusted.

---

## Changes

### 1. Color Tokens — `src/app/globals.css`

#### Dark mode (`.dark` block)

| Token | Current | Proposed | Reason |
|-------|---------|----------|--------|
| `--muted-foreground` | `oklch(0.70 0.030 235)` | `oklch(0.80 0.018 235)` | Raises contrast to ~6.2:1 on card. Reduced chroma reads as cool-gray, not blue. |
| `--foreground` | `oklch(0.97 0.012 230)` | `oklch(0.97 0.005 230)` | Near-neutral white — crisper against blue-tinted surfaces. Luminance unchanged. |
| `--card-foreground` | `oklch(0.97 0.012 230)` | `oklch(0.97 0.005 230)` | Matches `--foreground`. |
| `--popover-foreground` | `oklch(0.97 0.012 230)` | `oklch(0.97 0.005 230)` | Mirrors foreground — same chroma reduction for dropdowns/popovers. |
| `--card` | `oklch(0.155 0.050 248)` | `oklch(0.178 0.042 248)` | Cards step away from `--background` (L=0.115) more clearly. |
| `--border` | `oklch(0.265 0.055 248)` | `oklch(0.295 0.045 248)` | Crisper card edges without being harsh. |

#### Light mode (`:root` block)

| Token | Current | Proposed | Reason |
|-------|---------|----------|--------|
| `--muted-foreground` | `oklch(0.48 0.020 248)` | `oklch(0.43 0.012 248)` | Darker + less chromatic. Brings to ~5.8:1 on white. |
| `--background` | `oklch(0.99 0 0)` | `oklch(0.965 0.004 248)` | Very faint cool tint so white cards visibly float above canvas. |
| `--foreground` | `oklch(0.16 0.030 250)` | `oklch(0.13 0.018 250)` | Slightly darker, less chromatic — more neutral, easier to read. |
| `--card-foreground` | `oklch(0.16 0.030 250)` | `oklch(0.13 0.018 250)` | Matches `--foreground`. |
| `--popover-foreground` | `oklch(0.16 0.030 250)` | `oklch(0.13 0.018 250)` | Mirrors foreground — same chroma reduction for dropdowns/popovers. |

**Tokens not changed:** `--primary`, `--accent`, `--destructive`, all chart colors, all sidebar tokens, `--secondary`, `--muted` surface, `--background` (dark), `--ring`, `--input`.

---

### 2. Typography — `src/app/globals.css`

Bump the responsive `html` font-size ladder by 1px at mobile and sm. md stays at 16px (already correct).

| Breakpoint | Current | Proposed |
|------------|---------|----------|
| Mobile (base) | `14px` | `15px` |
| `sm` | `15px` | `16px` |
| `md` | `16px` | `16px` (unchanged) |

Effect on rem-based text classes at mobile → sm:
- `text-xs` (0.75rem): 10.5px → 11.25px → 12px
- `text-sm` (0.875rem): 12.25px → 13.1px → 14px

---

### 3. Opacity Multiplier Cleanup

Replace all `text-muted-foreground/70` and `text-muted-foreground/60` instances with plain `text-muted-foreground`. After the token lift, stacking opacity on top re-introduces the contrast problem.

**Files to grep and fix:**
- `src/components/agents/ConversationsTable.tsx` — search icon `/70`
- `src/components/agents/TaskQueueTable.tsx` — QUEUED chip `/60` and `/70`
- Any other component surfaced by: `grep -r "muted-foreground/[0-9]" src/`

---

### 4. Documentation Update — `docs/ui-patterns.md`

- Remove the `text-muted-foreground/70` prescription for microcopy (currently line ~473)
- Update guidance: smallest text uses `text-muted-foreground` unmodified; minimum size is `text-xs`
- Add note: never stack opacity on `text-muted-foreground` — the token itself is calibrated for contrast

---

## Files Modified

| File | Type of change |
|------|---------------|
| `src/app/globals.css` | 11 token value edits, 2 html font-size edits |
| `src/components/agents/ConversationsTable.tsx` | Remove opacity modifier on muted-foreground |
| `src/components/agents/TaskQueueTable.tsx` | Remove opacity modifier on muted-foreground |
| `docs/ui-patterns.md` | Remove `/70` prescription, update contrast guidance |
| Any other files with `muted-foreground/[0-9]` | Remove opacity modifiers (grep to confirm count) |

---

## Verification

1. `npm run dev` → open `/projects` (Kanban board) in **both dark and light modes** — task card descriptions and metadata labels must be clearly readable without squinting
2. Open `/agents/clients/[any]` — table rows, secondary text, and status chips must stand out
3. Check light mode canvas: card surfaces must visually lift off the page background
4. `grep -r "muted-foreground/[0-9]" src/` — should return zero results after cleanup
5. `npx tsc --noEmit` — no type errors (pure CSS/class changes)
