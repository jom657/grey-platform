# Dashboard UI Refresh — Design Spec

**Date:** 2026-05-10  
**Status:** Approved  
**Approach:** B — Token update + targeted components (4 files, no blast beyond the dashboard)

---

## 1. Overview

Replace the current electric-navy palette with a calmer deep-navy + sky-cyan direction. Cards lift more clearly off the darker canvas. Text hierarchy moves to a cooler slate scale. Sidebar active state sharpens with a sky-cyan accent edge. The existing layout, routing, and all data/interaction logic are untouched.

**Approved direction from visual brainstorm:**
- Background: `#070B14` (deeper navy, near-black)
- Card surface: `#142035` (B-level lift — moderate contrast off bg)
- Card border: `#1E293B` (soft separator)
- Primary / accent: `#38BDF8` (sky cyan, Tailwind sky-400)
- Text hierarchy: `#F8FAFC` → `#CBD5E1` → `#94A3B8` → `#64748B`

**Light mode (§7):** Approved direction is Option A — same canvas, same indigo primary. Three token edits in `:root` only: `--muted-foreground` chroma bump (washed neutral → proper cool slate), `--border` and `--input` slightly stronger. No canvas, card, primary, or sidebar token changes.

---

## 2. Token Changes — `src/app/globals.css`

Dark mode edits are inside the `.dark { … }` block only (§2.1–2.4). Light mode edits are in the `:root` block (§7) — three tokens only.

### 2.1 Core surface tokens

| Token | Current | New | Hex target |
|-------|---------|-----|------------|
| `--background` | `oklch(0.118 0.032 248)` | `oklch(0.085 0.022 248)` | `#070B14` |
| `--card` | `oklch(0.205 0.020 250)` | `oklch(0.165 0.040 248)` | `#142035` |
| `--popover` | `oklch(0.235 0.022 250)` | `oklch(0.185 0.040 248)` | elevated surface above card |
| `--secondary` | `oklch(0.245 0.022 250)` | `oklch(0.195 0.038 248)` | slightly above card |
| `--muted` | `oklch(0.22 0.020 250)` | `oklch(0.130 0.028 248)` | between bg and card |
| `--border` | `oklch(0.32 0.020 250)` | `oklch(0.210 0.030 248)` | `#1E293B` |
| `--input` | `oklch(0.40 0.025 250)` | `oklch(0.265 0.030 248)` | `#243244` area |

**Note on `--muted-foreground`:** The May 7 readability spec raised this to `oklch(0.84 0.008 250)` for WCAG AA on the old card surface (L=0.205). With the new darker card (L=0.165), `#94A3B8` (L≈0.700) produces a contrast ratio ≈ 5.4:1 on `#142035` — WCAG AA compliant. Roll back to `oklch(0.700 0.012 250)` to achieve the intended text hierarchy.

| Token | Current | New | Hex target |
|-------|---------|-----|------------|
| `--foreground` | `oklch(0.985 0 0)` | unchanged | `#F8FAFC` |
| `--card-foreground` | `oklch(0.985 0 0)` | unchanged | `#F8FAFC` |
| `--muted-foreground` | `oklch(0.84 0.008 250)` | `oklch(0.700 0.012 250)` | `#94A3B8` |

### 2.2 Brand / accent tokens

| Token | Current | New | Hex target |
|-------|---------|-----|------------|
| `--primary` | `oklch(0.78 0.16 230)` | `oklch(0.745 0.148 215)` | `#38BDF8` sky cyan |
| `--ring` | `oklch(0.78 0.16 230)` | `oklch(0.745 0.148 215)` | matches primary |
| `--accent` | `oklch(0.74 0.16 240)` | unchanged | keep violet-blue distinction |
| `--destructive` | `oklch(0.70 0.19 22)` | unchanged | rose/red |

`--primary-foreground` stays `oklch(0.13 0.050 250)` (dark text on bright sky cyan — correct).

### 2.3 Sidebar tokens

| Token | Current | New | Hex target |
|-------|---------|-----|------------|
| `--sidebar` | `oklch(0.118 0.032 248)` | `oklch(0.090 0.024 248)` | `#080D18` |
| `--sidebar-border` | `oklch(0.22 0.028 248)` | `oklch(0.115 0.025 248)` | very subtle |
| `--sidebar-foreground` | `oklch(0.92 0.006 250)` | `oklch(0.855 0.008 250)` | `#CBD5E1` (inactive text before /78 opacity) |
| `--sidebar-accent` | `oklch(0.20 0.025 250)` | `oklch(0.140 0.045 215)` | sky-tinted active bg |
| `--sidebar-accent-foreground` | `oklch(0.97 0.012 230)` | `oklch(0.930 0.018 215)` | `#E0F2FE` active text |
| `--sidebar-primary` | `oklch(0.78 0.16 230)` | `oklch(0.745 0.148 215)` | sky cyan active border |
| `--sidebar-ring` | `oklch(0.78 0.16 230)` | `oklch(0.745 0.148 215)` | matches primary |

**Sidebar active state rendered result** (all token-driven, no component change):
- Background: `oklch(0.140 0.045 215)` — faint sky-tinted highlight
- Left border: 3px `oklch(0.745 0.148 215)` — sky cyan `#38BDF8`
- Text: `oklch(0.930 0.018 215)` — `#E0F2FE`

**Inactive text rendered result:** `--sidebar-foreground` at `oklch(0.855)` with `/78` opacity modifier in the component produces effective perceived color ≈ `#9FA7B5` on the dark `#080D18` sidebar — close to the target `#94A3B8`.

### 2.4 Atmosphere (body::before) — update hue to match new primary

```css
/* Inside .dark body::before */
background: radial-gradient(
  ellipse 55% 35% at 50% -8%,
  oklch(0.745 0.18 215 / 0.16) 0%,   /* was 0.78 0.18 230 / 0.18 */
  oklch(0.600 0.15 220 / 0.05) 35%,  /* was 0.62 0.18 235 / 0.06 */
  transparent 70%
);
```

---

## 3. PulseCard Gradient Stops

The `PulseCard` surface in `company-pulse.tsx` and the inline `PULSE_SURFACE` in `dashboard/page.tsx` both use hardcoded oklch dark gradient stops tuned to the old background (L=0.118). They must be recalibrated to the new card surface (L=0.165) and background (L=0.085).

**Old stops:**
```
dark:from-[oklch(0.235_0.020_250)] dark:via-[oklch(0.215_0.020_250)] dark:to-[oklch(0.185_0.020_250)]
```

**New stops:**
```
dark:from-[oklch(0.188_0.042_248)] dark:via-[oklch(0.170_0.040_248)] dark:to-[oklch(0.150_0.038_248)]
```

Rationale: top of gradient (`from`) sits a touch above the new `--card` (L=0.165) for the luminous leading edge; bottom (`to`) at L=0.150 blends toward the new `--background` (L=0.085) creating depth without being jarring.

---

## 4. Component Changes — `src/app/(dashboard)/dashboard/page.tsx`

### 4.1 PULSE_SURFACE gradient stops
Replace the hardcoded dark stops in the `PULSE_SURFACE` string constant (search for `dark:from-[oklch(0.235`) with the new values from §3.

### 4.2 Priority badge — title case
Current: `task.priority.toLowerCase()` → renders "urgent", "high"  
New: `task.priority.charAt(0) + task.priority.slice(1).toLowerCase()` → renders "Urgent", "High"

### 4.3 Overdue duration — remove "about" prefix
Current: `formatDistanceToNow(new Date(task.dueDate!), { addSuffix: false })` — returns "about 2 months", "about 1 month", etc.

Replace with a module-level `formatOverdue(date: Date): string` helper defined above the `DashboardPage` async function (not inside it):

```ts
import { differenceInDays, differenceInMonths } from "date-fns";
// (add to existing date-fns import line)

function formatOverdue(date: Date): string {
  const now = new Date();
  const days = differenceInDays(now, date);
  if (days < 1)  return "< 1 day";
  if (days === 1) return "1 day";
  if (days < 7)  return `${days} days`;
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return weeks === 1 ? "1 week" : `${weeks} weeks`;
  }
  const months = differenceInMonths(now, date);
  return months === 1 ? "1 month" : `${months} months`;
}
```

Usage in the overdue task list (the `<span>` at the end of each overdue row):
```tsx
{formatOverdue(new Date(task.dueDate!))} overdue
```

`differenceInDays` and `differenceInMonths` are not yet imported in the file — add them to the existing `date-fns` import.

---

## 5. Component Changes — `src/components/dashboard/company-pulse.tsx`

### 5.1 PulseCard gradient stops
The `PulseCard` function (search for `dark:from-[oklch(0.235`) has the same hardcoded dark gradient stops. Apply the identical replacement from §3.

### 5.2 Section header — no change needed
The `CompanyPulse` outer wrapper already uses the standard eyebrow pattern from ui-patterns.md §3 (Sparkles icon + gradient rule + optional right chip). It is correct as-is.

### 5.3 SectionHeader component — no change needed
The inner `SectionHeader` helper (icon chip + title + subtitle + optional action) already matches ui-patterns.md §2. Correct as-is.

---

## 6. sidebar.tsx — no component changes

All sidebar visual changes are fully token-driven (§2.3). The `NavItem` component already uses:
- `border-l-[3px] border-sidebar-primary` for active indicator
- `bg-sidebar-accent text-sidebar-accent-foreground` for active background/text
- `text-sidebar-foreground/78` for inactive text
- `hover:bg-sidebar-accent/60` for hover

With new token values, this produces the correct behavior: sky-cyan border, faint cyan active bg, `#E0F2FE` active text, `~#9FA7B5` inactive text. No edits to `sidebar.tsx`.

---

## 7. Light Mode Token Changes — `src/app/globals.css` (`:root` block)

**Approved direction: Option A** — same canvas (`#f5f7fa`), same white cards, same indigo primary (`#6366f1`). The sole issue was secondary text appearing washed due to near-zero chroma on `--muted-foreground` and `--border`. Canvas, cards, primary, and sidebar tokens are **unchanged**.

Text hierarchy target (all semantic tokens, no hardcoded hex in components):
- Tier 1 (titles, numbers): `--foreground` → unchanged, `oklch(0.13 0.005 250)` ≈ `#0f172a`
- Tier 2 (labels, body): `--card-foreground` → unchanged, same as foreground
- Tier 3 (secondary, sub-labels): `--muted-foreground` → **changed** (see below)
- Tier 4 (separators): `--border` → **changed** (see below)

### 7.1 Core text tokens

| Token | Current | New | Rationale |
|-------|---------|-----|-----------|
| `--muted-foreground` | `oklch(0.43 0.008 250)` | `oklch(0.430 0.028 252)` | Chroma 0.008→0.028 gives proper cool slate character (≈ `#475569` family) without changing lightness. Low chroma makes neutral gray look washed against the cool canvas even at the same L value. |

`--foreground`, `--card-foreground`, `--popover-foreground`, `--secondary-foreground` — all unchanged.

### 7.2 Border tokens

| Token | Current | New | Rationale |
|-------|---------|-----|-----------|
| `--border` | `oklch(0.86 0.008 250)` | `oklch(0.852 0.016 252)` | Slightly darker + more chromatic — card edges read clearly against white cards on the off-white canvas. Hex target: `≈ #ccd4de`. |
| `--input` | `oklch(0.82 0.012 250)` | `oklch(0.812 0.018 252)` | Aligns with border change; input recessing reads more clearly on the canvas. |

`--sidebar-border` — unchanged (`oklch(0.88 0.006 250)`); sidebar border is fine as-is.

### 7.3 Sidebar light mode tokens — no changes

The sidebar in light mode already produces readable inactive nav text through the NavItem's `/78` opacity modifier applied to `--sidebar-foreground: oklch(0.18 0.030 250)`. Blended result on the canvas: ≈ `#475665` — effectively slate-600 quality. No edits needed.

### 7.4 Not changing in light mode

| Token | Why unchanged |
|-------|--------------|
| `--background` | Option A: keep `oklch(0.965 0.003 250)` (same canvas) |
| `--card` | Keep `oklch(1 0 0)` white cards |
| `--primary` | Keep `oklch(0.50 0.17 248)` indigo |
| `--primary-foreground` | Unchanged |
| `--accent`, `--destructive` | Unchanged |
| `--secondary`, `--muted` | Unchanged |
| All sidebar tokens | Unchanged (token-driven nav already produces ≈ slate-600 inactive text) |

---

## 8. Files Modified

| File | Changes |
|------|---------|
| `src/app/globals.css` | 14 token edits in `.dark` block + `body::before` atmosphere hue + 3 token edits in `:root` block (light mode) |
| `src/app/(dashboard)/dashboard/page.tsx` | PULSE_SURFACE stops + badge casing + `formatOverdue` helper + import |
| `src/components/dashboard/company-pulse.tsx` | PulseCard gradient stops only |
| `src/components/shared/sidebar.tsx` | None (token-driven) |

**Not in scope** (inherits new palette automatically via tokens, no structural review):
- `src/components/project/projects-table.tsx` — also has hardcoded PulseCard stops; may queue a follow-up pass
- All agent, kanban, project, and other pages

---

## 9. Verification

1. `npx tsc --noEmit` — no type errors
2. `npm run dev` → open `/dashboard` in **dark mode**: cards clearly lift off the darker canvas, sky-cyan KPI accent lines visible, sidebar active item has sky-cyan left edge + faint cyan bg
3. Switch to **light mode**: muted text reads clearly on white cards (sub-labels, pulse card headers, "View all" links — all ≥ slate-600 contrast quality), card borders crisply visible against the canvas
4. Inspect overdue task rows: badges read "Urgent" / "High" (title case), duration reads "2 months overdue" (no "about")
5. Hover sidebar items in light mode: inactive → cool dark slate, hover → accent bg, active → indigo left edge
6. Hover sidebar items in dark mode: inactive → `~#9FA7B5`, hover → slightly lighter, active → `#E0F2FE`
7. Check `body::before` glow in dark mode: soft sky-tinted top-center radial, lower opacity than before
