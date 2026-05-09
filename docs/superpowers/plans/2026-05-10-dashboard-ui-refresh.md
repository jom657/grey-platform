# Dashboard UI Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply the approved dark-mode palette (deep navy + sky cyan) and light-mode readability improvements across three files — globals.css, dashboard/page.tsx, and company-pulse.tsx — without touching layout, routing, or data logic.

**Architecture:** All dark-mode visual changes are CSS token edits in the `.dark` block of `globals.css`; light-mode changes are three token edits in the `:root` block. Component changes are limited to hardcoded gradient class strings (two files), priority badge casing, and one date-fns helper swap.

**Tech Stack:** Tailwind CSS v4 (oklch color space), Next.js App Router, TypeScript, date-fns

---

## File Map

| File | What changes |
|------|-------------|
| `src/app/globals.css` | 16 token edits in `.dark` block + `body::before` gradient hue + 3 token edits in `:root` block |
| `src/app/(dashboard)/dashboard/page.tsx` | PULSE_SURFACE gradient string · date-fns import · `formatOverdue` helper · badge casing · overdue span |
| `src/components/dashboard/company-pulse.tsx` | PulseCard gradient string only |
| `src/components/shared/sidebar.tsx` | **Not touched** — changes are fully token-driven |

---

## Task 1: Dark mode — surface + foreground tokens

**Files:**
- Modify: `src/app/globals.css` (`.dark` block)

- [ ] **Step 1.1: Replace the 7 surface tokens in the `.dark` block**

Open `src/app/globals.css`. Inside the `.dark { … }` block, replace these lines exactly:

```css
/* OLD — find and replace these 7 lines */
  --background: oklch(0.118 0.032 248);
  --card: oklch(0.205 0.020 250);
  --popover: oklch(0.235 0.022 250);
  --secondary: oklch(0.245 0.022 250);
  --muted: oklch(0.22 0.020 250);
  --border: oklch(0.32 0.020 250);
  --input: oklch(0.40 0.025 250);
```

```css
/* NEW */
  --background: oklch(0.085 0.022 248);
  --card: oklch(0.165 0.040 248);
  --popover: oklch(0.185 0.040 248);
  --secondary: oklch(0.195 0.038 248);
  --muted: oklch(0.130 0.028 248);
  --border: oklch(0.210 0.030 248);
  --input: oklch(0.265 0.030 248);
```

- [ ] **Step 1.2: Roll back `--muted-foreground` in the `.dark` block**

In the same `.dark` block, find and replace:

```css
/* OLD */
  --muted-foreground: oklch(0.84 0.008 250);
```

```css
/* NEW */
  --muted-foreground: oklch(0.700 0.012 250);
```

Rationale: the May 7 readability pass over-raised this for the old card surface. The new darker card (L=0.165) gives adequate contrast at L=0.700.

---

## Task 2: Dark mode — brand + sidebar tokens

**Files:**
- Modify: `src/app/globals.css` (`.dark` block)

- [ ] **Step 2.1: Replace primary + ring tokens**

In the `.dark` block, find and replace:

```css
/* OLD */
  --primary: oklch(0.78 0.16 230);
```

```css
/* NEW */
  --primary: oklch(0.745 0.148 215);
```

Find and replace:

```css
/* OLD */
  --ring: oklch(0.78 0.16 230);
```

```css
/* NEW */
  --ring: oklch(0.745 0.148 215);
```

- [ ] **Step 2.2: Replace the 7 sidebar tokens**

In the `.dark` block, find and replace each of these individually:

```css
/* OLD */
  --sidebar: oklch(0.118 0.032 248);
```
```css
/* NEW */
  --sidebar: oklch(0.090 0.024 248);
```

```css
/* OLD */
  --sidebar-border: oklch(0.22 0.028 248);
```
```css
/* NEW */
  --sidebar-border: oklch(0.115 0.025 248);
```

```css
/* OLD */
  --sidebar-foreground: oklch(0.92 0.006 250);
```
```css
/* NEW */
  --sidebar-foreground: oklch(0.855 0.008 250);
```

```css
/* OLD */
  --sidebar-accent: oklch(0.20 0.025 250);
```
```css
/* NEW */
  --sidebar-accent: oklch(0.140 0.045 215);
```

```css
/* OLD */
  --sidebar-accent-foreground: oklch(0.97 0.012 230);
```
```css
/* NEW */
  --sidebar-accent-foreground: oklch(0.930 0.018 215);
```

```css
/* OLD */
  --sidebar-primary: oklch(0.78 0.16 230);
```
```css
/* NEW */
  --sidebar-primary: oklch(0.745 0.148 215);
```

```css
/* OLD */
  --sidebar-ring: oklch(0.78 0.16 230);
```
```css
/* NEW */
  --sidebar-ring: oklch(0.745 0.148 215);
```

---

## Task 3: Dark mode atmosphere + light mode tokens

**Files:**
- Modify: `src/app/globals.css` (`.dark body::before` + `:root` block)

- [ ] **Step 3.1: Update the dark mode atmosphere gradient**

Find the `.dark body::before` rule. Replace the `background:` value:

```css
/* OLD */
  .dark body::before {
    background:
      radial-gradient(
        ellipse 55% 35% at 50% -8%,
        oklch(0.78 0.18 230 / 0.18) 0%,
        oklch(0.62 0.18 235 / 0.06) 35%,
        transparent 70%
      );
  }
```

```css
/* NEW */
  .dark body::before {
    background:
      radial-gradient(
        ellipse 55% 35% at 50% -8%,
        oklch(0.745 0.18 215 / 0.16) 0%,
        oklch(0.600 0.15 220 / 0.05) 35%,
        transparent 70%
      );
  }
```

- [ ] **Step 3.2: Update light mode tokens in the `:root` block**

In the `:root { … }` block (not `.dark`), find and replace:

```css
/* OLD */
  --muted-foreground: oklch(0.43 0.008 250);
```
```css
/* NEW */
  --muted-foreground: oklch(0.430 0.028 252);
```

```css
/* OLD */
  --border: oklch(0.86 0.008 250);
```
```css
/* NEW */
  --border: oklch(0.852 0.016 252);
```

```css
/* OLD */
  --input: oklch(0.82 0.012 250);
```
```css
/* NEW */
  --input: oklch(0.812 0.018 252);
```

- [ ] **Step 3.3: Commit globals.css**

```bash
git add src/app/globals.css
git commit -m "design(theme): apply deep-navy + sky-cyan dark mode palette + light mode readability"
```

---

## Task 4: dashboard/page.tsx — PULSE_SURFACE gradient

**Files:**
- Modify: `src/app/(dashboard)/dashboard/page.tsx`

- [ ] **Step 4.1: Replace the dark gradient stops in PULSE_SURFACE**

Find the `PULSE_SURFACE` constant (around line 432). Replace only the one gradient line:

```ts
// OLD — find this exact string inside the PULSE_SURFACE array
  "dark:from-[oklch(0.235_0.020_250)] dark:via-[oklch(0.215_0.020_250)] dark:to-[oklch(0.185_0.020_250)]",
```

```ts
// NEW
  "dark:from-[oklch(0.188_0.042_248)] dark:via-[oklch(0.170_0.040_248)] dark:to-[oklch(0.150_0.038_248)]",
```

The three other lines of PULSE_SURFACE are unchanged.

---

## Task 5: dashboard/page.tsx — date-fns import + formatOverdue helper

**Files:**
- Modify: `src/app/(dashboard)/dashboard/page.tsx`

- [ ] **Step 5.1: Extend the date-fns import**

Find the existing date-fns import block (around line 15):

```ts
// OLD
import {
  formatDistanceToNow,
  subWeeks,
  subMonths,
  subDays,
  startOfWeek,
  startOfMonth,
  startOfDay,
} from "date-fns";
```

```ts
// NEW — add differenceInDays and differenceInMonths
import {
  formatDistanceToNow,
  differenceInDays,
  differenceInMonths,
  subWeeks,
  subMonths,
  subDays,
  startOfWeek,
  startOfMonth,
  startOfDay,
} from "date-fns";
```

- [ ] **Step 5.2: Add the formatOverdue helper at module level**

Search for `export default async function DashboardPage` (or `async function DashboardPage`). Insert the following function **immediately before** that line, at module level (not inside any function):

```ts
function formatOverdue(date: Date): string {
  const now = new Date();
  const days = differenceInDays(now, date);
  if (days < 1) return "< 1 day";
  if (days === 1) return "1 day";
  if (days < 7) return `${days} days`;
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return weeks === 1 ? "1 week" : `${weeks} weeks`;
  }
  const months = differenceInMonths(now, date);
  return months === 1 ? "1 month" : `${months} months`;
}
```

---

## Task 6: dashboard/page.tsx — badge casing + overdue text

**Files:**
- Modify: `src/app/(dashboard)/dashboard/page.tsx`

- [ ] **Step 6.1: Fix priority badge to title case**

Find the badge rendering (around line 577):

```tsx
// OLD
  {task.priority.toLowerCase()}
```

```tsx
// NEW
  {task.priority.charAt(0) + task.priority.slice(1).toLowerCase()}
```

This produces "Urgent" and "High" instead of "urgent" and "high". The surrounding `<Badge>` JSX is unchanged.

- [ ] **Step 6.2: Replace formatDistanceToNow with formatOverdue in the overdue span**

Find the overdue span (around line 691):

```tsx
// OLD
<span className="text-[11px] font-medium text-rose-500 shrink-0 whitespace-nowrap bg-rose-500/10 rounded-md px-1.5 py-0.5">
  {formatDistanceToNow(new Date(task.dueDate!), {
    addSuffix: false,
  })}{" "}
  overdue
</span>
```

```tsx
// NEW
<span className="text-[11px] font-medium text-rose-500 shrink-0 whitespace-nowrap bg-rose-500/10 rounded-md px-1.5 py-0.5">
  {formatOverdue(new Date(task.dueDate!))}{" "}
  overdue
</span>
```

- [ ] **Step 6.3: Type check dashboard/page.tsx**

```bash
npx tsc --noEmit
```

Expected: no errors. If `formatDistanceToNow` is now unused, TypeScript won't error (it's still imported — that's fine; the import was already there and the function may be used elsewhere in the file). If you get an "unused import" lint warning, check whether `formatDistanceToNow` appears elsewhere in the file before removing it from the import.

- [ ] **Step 6.4: Commit dashboard/page.tsx**

```bash
git add src/app/(dashboard)/dashboard/page.tsx
git commit -m "design(dashboard): recalibrate dark pulse gradient, title-case badges, precise overdue helper"
```

---

## Task 7: company-pulse.tsx — PulseCard gradient

**Files:**
- Modify: `src/components/dashboard/company-pulse.tsx`

- [ ] **Step 7.1: Replace the dark gradient stops in PulseCard**

Find the `PulseCard` function (line 164) and its `className` array (lines 167–174). Replace only the one gradient line:

```ts
// OLD — inside the className array
  "dark:from-[oklch(0.235_0.020_250)] dark:via-[oklch(0.215_0.020_250)] dark:to-[oklch(0.185_0.020_250)]",
```

```ts
// NEW
  "dark:from-[oklch(0.188_0.042_248)] dark:via-[oklch(0.170_0.040_248)] dark:to-[oklch(0.150_0.038_248)]",
```

The five other lines in the className array are unchanged.

- [ ] **Step 7.2: Type check company-pulse.tsx**

```bash
npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 7.3: Commit company-pulse.tsx**

```bash
git add src/components/dashboard/company-pulse.tsx
git commit -m "design(pulse): recalibrate dark PulseCard gradient to new card surface"
```

---

## Task 8: Visual verification

**Files:** None (read-only verification)

- [ ] **Step 8.1: Start dev server**

```bash
npm run dev
```

Navigate to `http://localhost:3000/dashboard`.

- [ ] **Step 8.2: Dark mode checks**

Switch to dark mode. Verify all of the following:

| Check | Expected |
|-------|----------|
| Canvas colour | Near-black deep navy (`#070B14`) — noticeably darker than before |
| Card surface | Clearly lifts off the canvas (`#142035` — visible separation) |
| KPI accent lines | Sky cyan (`#38BDF8`) — not the old electric blue |
| Sidebar active item | 3px sky-cyan left border + faint cyan background + `#E0F2FE` text |
| Sidebar inactive items | Approximately `#9FA7B5` — cooler than before |
| Top-of-page glow | Soft sky-tinted radial from the top centre (lower opacity than before) |
| Priority badges | "Urgent" (capital U), "High" (capital H) |
| Overdue duration | "2 months overdue" — no "about" prefix |

- [ ] **Step 8.3: Light mode checks**

Switch to light mode. Verify:

| Check | Expected |
|-------|----------|
| Canvas colour | Unchanged — same off-white (`#f5f7fa`) |
| KPI sub-labels ("In progress now") | Clearly readable dark slate — not washed out |
| Pulse card section headers ("● Top Overdue") | Visibly dark, not faint |
| "View all →" links | Legible dark slate |
| Sidebar inactive nav items | Cool dark slate — clearly readable |
| Card borders | Slightly crisper than before — cards more defined on the canvas |
| Primary buttons / active sidebar | Unchanged indigo |
| No "about" prefix | Overdue rows still read "2 months overdue" |

- [ ] **Step 8.4: No regressions**

Check these pages still render correctly in both modes (no obvious breakage from token cascade):
- `/dashboard` (already checked above)
- `/projects` (kanban board — card and column surfaces)
- `/agents` (any agents page — confirm light mode card surfaces look fine)

---

## Notes for implementer

- **`formatDistanceToNow` import**: After Step 6.2, this function is no longer called in the JSX. If it's only used in this one spot, you can remove it from the import in Step 5.1 instead of adding it back. Check with `grep -n "formatDistanceToNow" src/app/\(dashboard\)/dashboard/page.tsx` before deciding.
- **Sidebar.tsx**: Do not touch this file. All sidebar changes are token-driven.
- **projects-table.tsx**: Has the same hardcoded PulseCard stops — flagged as out of scope for this pass. Queue a follow-up if the old stops are visually obvious after this change.
