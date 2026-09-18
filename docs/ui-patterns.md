# UI Patterns — MagnetOS Design System

This document captures the visual language of MagnetOS. **Apply these patterns when building any new feature** so the app stays cohesive. Read it whole before adding new UI surfaces.

> Foundation: Tailwind CSS v4 with `oklch` theme tokens (see `src/app/globals.css`), Plus Jakarta Sans, Lucide icons, shadcn/ui primitives. Always design and verify in **both** light and dark modes.

---

## 0. App canvas theme — the official dark-mode standard

**This is the theme of the app.** Every page rendered inside `(dashboard)/layout.tsx` automatically gets it — the layout wraps `<main>` with the `app-canvas` class. No per-page setup required.

> Source: ported pixel-for-pixel from the SEO Command Dashboard reference (`D:/IDMAcommerce/Codex/seo-dashboard.html`). All hex values, gradients, and chrome recipes match the source.

### Canvas atmosphere
Painted on `.dark .app-canvas`:
- Three corner radial accents: **teal** at top-left (`rgba(24,207,227,0.13)`), **deep navy** at top-right (`rgba(23,61,115,0.32)`), **soft amber** at center (`rgba(209,180,111,0.07)`).
- Base diagonal gradient: `linear-gradient(135deg, #05070b 0%, #0a1118 48%, #060708 100%)` (lifted middle stop so cards in the mid-band gain backdrop contrast).
- Grid texture overlay: `48 × 48 px` hairlines at `rgba(220,226,222,0.05)`, masked-fade toward the bottom.
- **`background-attachment: fixed`** on both the gradient stack and the grid pseudo-element — they stay anchored to the viewport as the user scrolls inside the dashboard `<main>`.

### Token overrides (dark mode only)
Inside `.dark .app-canvas`, the shadcn tokens are pinned to the reference's exact hex values:

| Token | Value | Maps to reference |
| --- | --- | --- |
| `--background` | `#05070b` | `--bg` |
| `--card` / `--popover` | `#0b1118` | `--panel-solid` |
| `--foreground` | `#ffffff` | `--text` |
| `--muted-foreground` | `#c7d1d3` | `--muted` |
| `--primary` / `--accent` / `--ring` | `#18cfe3` | `--teal` |
| `--secondary` | `#173d73` | `--blue` |
| `--border` | `rgba(220,226,222,0.12)` | `--line` |
| `--destructive` | `#cf7d7d` | `--red` |

Every Tailwind utility (`bg-card`, `border-border/60`, `text-foreground/[0.08]`, `text-muted-foreground`, `bg-primary/12`, etc.) cascades to these values automatically. **You do not need to write `dark:bg-[#0b1118]`-style overrides.**

### Card chrome — reference's `.panel` / `.metric-card`

Use `AnalyticsCard` (in `src/components/analytics/AnalyticsCard.tsx`) for any premium lifted panel. Two variants:
- `elevated` (default) — for standalone cards (KPI tiles, hero panels).
- `container` — same chrome, used when the card wraps inner sub-cards (so the dev signals intent).

Both apply the `analytics-card-elevated` / `analytics-card-container` class hook. Painted recipe (in `globals.css` under `.dark .app-canvas`):

```css
border: 1px solid rgba(220, 226, 222, 0.14);
border-radius: 8px;
background:
  linear-gradient(150deg, rgba(24, 207, 227, 0.08), rgba(255, 255, 255, 0.06)),
  rgba(22, 28, 34, 0.82);
box-shadow: 0 24px 66px rgba(0, 0, 0, 0.42);
backdrop-filter: blur(22px);
```

Every shadcn `<Card>` (`data-slot="card"`) inside `.app-canvas` picks up the same recipe automatically — no need to wrap them in `AnalyticsCard`.

### Sub-card chrome — reference's `.data-card`

For inner sub-cards (metric tiles, chart wraps, breakdown lists), apply the `analytics-subcard` class. Recipe:

```css
border: 1px solid rgba(220, 226, 222, 0.16);
border-radius: 8px;
background:
  linear-gradient(150deg, rgba(24, 207, 227, 0.07), rgba(255, 255, 255, 0.045)),
  rgba(255, 255, 255, 0.07);
```

The shared primitives in `src/components/analytics/primitives.tsx` (`MetricTile`, `Tile`, `Subsection wrap`, `AnalyticsDataTable`) already attach this class. For ad-hoc inner cards, drop `analytics-subcard` onto the wrapper div alongside its content classes.

### Tables

Inside `.dark .app-canvas`, every `<table>` automatically picks up:
- Header row: `rgba(255,255,255,0.045)` tint, uppercase `#c0ccdf` labels, `0.08em` letter-spacing.
- Row divider: `1px solid rgba(220,226,222,0.12)` hairline.
- Hover: `rgba(255,255,255,0.04)` row background.

For tables where each row should read as a separate card (e.g., Client Health Score), use `<table class="border-separate border-spacing-y-2">` and apply card chrome to the row's `<td>`s — first cell gets `rounded-l-xl border-l`, last cell gets `rounded-r-xl border-r`, all cells share `border-y` + the analytics-subcard gradient.

### Form fields

`input`, `select`, `textarea` inside `.dark .app-canvas` get:
```css
background-color: rgba(16, 20, 22, 0.74);
border-color: rgba(220, 226, 222, 0.12);
color: #ffffff;
box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
```

### Charts

`AreaSparkline` and `DualLineChart` (`src/components/analytics/charts.tsx`):
- **Smooth Catmull-Rom → cubic-bezier curves** instead of straight `M L L L` segments.
- **SVG Gaussian-blur glow filter** (`feGaussianBlur stdDeviation="3"` merged with source) on the line for the reference's luminous look.
- Default `height = 380` on `AreaSparkline` so the 3:1 reference aspect ratio holds on wide containers.

### Sidebar / left rail — ported from reference

The sidebar is a **full-viewport-height left rail** (sibling of `Navbar + main`, not below the navbar). Its own header sits at `h-14` flush with the top of the screen, matching the navbar height to its right.

**Layout structure** (`src/app/(dashboard)/layout.tsx`):
```tsx
<div className="dashboard-shell flex h-screen overflow-hidden">
  <Sidebar />                                {/* full height left rail */}
  <div className="flex flex-1 flex-col overflow-hidden">
    <Navbar />                               {/* h-14, right of sidebar */}
    <main className="app-canvas flex-1 overflow-auto">{children}</main>
  </div>
</div>
```

**Brand placement**: the brand lives inside the sidebar header — **not** in the navbar.
- Expanded (`md:w-[210px]`): glowing 44px logo plate + "MagnetOS" wordmark on the left, collapse button on the right.
- Collapsed (`md:w-[52px]`): 34px logo plate centered in the h-14 header (clickable → `/dashboard`); expand button on a short row beneath it.
- Mobile drawer: brand row at top mirrors the expanded layout.

Use `BrandLogo`'s new `markPx` prop to size the logo plate independently of the wordmark (`size` still controls the text).

**Panel chrome** — `.dark .sidebar-panel`:
```css
background:
  linear-gradient(180deg, rgba(5, 9, 14, 0.95), rgba(8, 13, 17, 0.92)),
  #05070b;
backdrop-filter: blur(20px);
box-shadow: inset -1px 0 0 rgba(24, 207, 227, 0.08);  /* teal inner edge */
border-right-color: rgba(220, 226, 222, 0.12);
```

**Active nav highlight** — `.dark .sidebar-panel .sidebar-active-highlight`:
```css
background:
  linear-gradient(90deg, rgba(24, 207, 227, 0.14), rgba(23, 61, 115, 0.22));
border-color: rgba(24, 207, 227, 0.28);
box-shadow: inset 0 0 16px rgba(24, 207, 227, 0.10);
color: #ffffff;
```

Every nav row in `sidebar.tsx` carries `border border-transparent` as a base so the highlight border paints in place without nudging layout. Apply the highlight by adding the `sidebar-active-highlight` class alongside `bg-sidebar-accent` on active rows; hover on non-active rows is handled by a softer global rule.

**Brand mark glow** — `.dark .sidebar-panel .brand-mark`:
```css
border-radius: 8px;
background: radial-gradient(circle at 50% 50%,
  rgba(24, 207, 227, 0.22), rgba(5, 7, 11, 0.94) 70%);
box-shadow:
  0 0 20px rgba(24, 207, 227, 0.22),         /* outer halo */
  inset 0 0 14px rgba(220, 226, 222, 0.08);  /* inner highlight */
overflow: hidden;
```

Scoped to dark sidebar only — login/landing surfaces stay clean. The `BrandLogo` component now stamps `.brand-mark` on the logo wrapper unconditionally; the CSS gates the glow by ancestor.

### Light mode

Light mode is **untouched** by the app-canvas theme — the overrides only fire inside `.dark .app-canvas` and `.dark .sidebar-panel`. The original `:root` light tokens (deep blue brand, soft white card) and component patterns (PulseCard, SectionHeader, etc.) documented in sections 1+ below continue to apply in light mode.

### Recipe — adding a new dashboard page

1. Drop a new page under `src/app/(dashboard)/<route>/page.tsx`.
2. The layout already wraps `<main>` with `app-canvas` — your page automatically gets the canvas atmosphere, the full-height sidebar, and the navbar.
3. Inside, use `AnalyticsCard` for hero panels and shadcn `<Card>` for everything else. Both inherit the panel chrome.
4. For inner sub-cards (metric tiles, chart wraps, breakdown boxes), use the helpers in `primitives.tsx` (`MetricTile`, `Tile`, `Subsection wrap`, `AnalyticsDataTable`) — they all carry `analytics-subcard` already.
5. For inline custom sub-cards, add `className="analytics-subcard rounded-xl border border-border/60 ..."` to your wrapper div. The CSS rule provides dark-mode chrome; the Tailwind classes provide light-mode chrome.
6. For form inputs, render plain `<input>` / `<select>` / `<textarea>` (or shadcn variants) — the `.dark .app-canvas input/select/textarea` rule paints the reference's translucent panel finish automatically.
7. For tables, render a plain `<table>` (or `AnalyticsDataTable`) — the global rule applies the reference's uppercase headers + hairline row dividers + hover tint.
8. For charts, prefer `AreaSparkline` / `DualLineChart` from `analytics/charts.tsx` — they ship the Catmull-Rom curve smoothing + SVG Gaussian-blur glow filter and the correct 3:1 default aspect ratio. Match the chart's accent to the section's identity color (FB → sky, Google Ads → amber, LSA → emerald, etc. — see CLAUDE.md "Analytics Module").
9. **Don't add a per-page brand or sidebar** — both are owned by the layout. **Don't reintroduce `bg-background`-fill page wrappers** — they punch a hole through the canvas atmosphere.

---

## Aesthetic direction — "flight-deck precision"

- **Dark-first identity**: deep navy canvas + electric primary blue + atmospheric corner glows
- **Hairline scaffolding**: 1px guides at edges, soft drop shadows, no heavy borders or boxed cards
- **Semantic color discipline**: color carries *meaning* (overdue = rose, urgent = amber, complete = emerald, active = primary blue, almost-there = cyan). Neutrals dominate; accents punctuate.
- **Tabular numerics everywhere** for stats / counts / dates / percentages — `tabular-nums tracking-tight`
- **Generous space + tight typography** — small body sizes (10.5–13.5px) compensated by airy padding

---

## 1. Premium card surface (`PulseCard` / table wrapper)

Used for the projects table wrapper and every Dashboard pulse card. Reuse this exact shell whenever you need a "lifted pane" that sits above the canvas.

```tsx
<div
  className={[
    "relative isolate overflow-hidden rounded-2xl p-5",
    // Ring — softer in light, crisper in dark
    "ring-1 ring-border/70 dark:ring-foreground/[0.08]",
    // Light surface: subtle blue wash on white
    "bg-gradient-to-b from-primary/[0.04] via-card to-card",
    // Dark surface: explicit oklch ladder, blends into canvas at bottom
    "dark:from-[oklch(0.17_0.05_248)] dark:via-[oklch(0.15_0.048_248)] dark:to-[oklch(0.135_0.046_248)]",
    // Light shadow: clean, low-key
    "shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)]",
    // Dark shadow: layered insets + ambient drop
    "dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]",
  ].join(" ")}
>
  {/* Top accent line — luminous brand edge */}
  <span
    aria-hidden
    className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent"
  />
  {/* Soft corner glow — atmosphere */}
  <span
    aria-hidden
    className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.06] dark:bg-primary/[0.08] blur-3xl"
  />
  <div className="relative">{children}</div>
</div>
```

### Rules
- **Always include** the top accent line — it's the signature detail
- **Always include at least one corner glow** — without it the card feels flat
- For tables: omit `p-5` (the table provides its own padding); add a second corner glow at `-bottom-24 -left-24` with `bg-cyan-500/[0.04]` for added depth
- The dark gradient stops `0.17 → 0.15 → 0.135` are tuned to blend into `--background` (`0.115`) at the bottom — **don't change these without a reason**
- `globals.css` already dims `blur-3xl` elements in light mode (`filter: saturate(0.55) brightness(1.04)`) — don't fight it

---

## 2. Section header

Every card opens with this exact pattern: icon chip + title + optional subtitle + optional right-aligned action.

```tsx
function SectionHeader({
  icon: Icon,
  title,
  subtitle,
  iconClass = "bg-primary/12 text-primary ring-primary/20",
  action,
}) {
  return (
    <div className="flex items-center justify-between gap-3 mb-4">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className={`flex h-9 w-9 items-center justify-center rounded-xl ring-1 ring-inset shrink-0 ${iconClass}`}>
          <Icon className="h-[17px] w-[17px]" />
        </div>
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold tracking-tight">{title}</h3>
          {subtitle && (
            <p className="text-[11px] text-muted-foreground mt-0.5">{subtitle}</p>
          )}
        </div>
      </div>
      {action}
    </div>
  );
}
```

### Icon-chip semantic colors
Match the chip color to the card's purpose:

| Purpose | iconClass |
|--|--|
| Default / agent / RAG / neutral | `bg-primary/12 text-primary ring-primary/20` |
| Overdue / destructive | `bg-rose-500/12 text-rose-500 ring-rose-500/25` |
| Urgent / warning | `bg-amber-500/12 text-amber-500 ring-amber-500/25` |
| Success / completed | `bg-emerald-500/12 text-emerald-500 ring-emerald-500/25` |
| Memory / forbidden | `bg-rose-500/12 text-rose-500 ring-rose-500/25` |
| Knowledge / accent | `bg-accent/12 text-accent ring-accent/20` |

### Action slot patterns
```tsx
// "View all" link
<Link href="..." className="rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors flex items-center gap-1">
  View all <ArrowRight className="h-3 w-3" />
</Link>

// Segmented toggle (Daily/Weekly/Monthly etc.)
<div className="flex items-center gap-0.5 rounded-md p-0.5 bg-muted/50 ring-1 ring-inset ring-border/40">
  {options.map((o) => (
    <button
      key={o}
      onClick={() => setValue(o)}
      className={`px-2 py-0.5 text-[10.5px] font-medium rounded-sm transition-colors ${
        value === o
          ? "bg-card text-foreground shadow-sm ring-1 ring-inset ring-border/60"
          : "text-muted-foreground hover:text-foreground"
      }`}
    >
      {label}
    </button>
  ))}
</div>
```

---

## 3. Section eyebrow (page-level)

For grouping multiple cards under a labeled section (e.g., the Company Pulse heading):

```tsx
<div className="flex items-center gap-3">
  <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
    <Sparkles className="h-3 w-3" />
    Section Name
  </p>
  <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
  {/* Optional right-side summary chip */}
</div>
```

The `Sparkles` icon signals AI/intelligent content. For non-AI sections, use a more specific lucide icon.

---

## 4. Status / semantic chips

All chips share the same shape and weight; only color differs.

```tsx
// Generic chip
<span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none ring-1 ring-inset ${chipClass}`}>
  <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dotClass}`} />
  {label}
</span>
```

### Chip color recipes (theme-aware)
```ts
const STATUS_CHIPS = {
  ONBOARDING:  "bg-slate-500/10 text-slate-600 dark:text-slate-300 ring-slate-500/20",
  IN_PROGRESS: "bg-blue-500/10 text-blue-700 dark:text-blue-300 ring-blue-500/25",
  IN_REVIEW:   "bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-amber-500/25",
  COMPLETED:   "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-emerald-500/25",
  CANCELED:    "bg-rose-500/10 text-rose-600 dark:text-rose-300 ring-rose-500/20",
};

const STATUS_DOTS = {
  ONBOARDING:  "bg-slate-400",
  IN_PROGRESS: "bg-blue-500",
  IN_REVIEW:   "bg-amber-500",
  COMPLETED:   "bg-emerald-500",
  CANCELED:    "bg-rose-400",
};
```

### Neutral chip (no semantic color)
For utility tags like department badges:

```tsx
const NEUTRAL_CHIP =
  "inline-flex items-center rounded-md px-1.5 py-0.5 text-[10.5px] font-medium leading-[1.4] whitespace-nowrap " +
  // Light: muted with crisp ring
  "bg-muted/80 text-foreground/75 ring-1 ring-inset ring-border/70 " +
  // Dark: subtle translucent layer
  "dark:bg-foreground/[0.06] dark:text-foreground/80 dark:ring-foreground/[0.09]";
```

---

## 5. Avatar palette (per-id color hash)

Avatars get diversified colors via deterministic hash. Always use this — never default to one color.

```tsx
const AVATAR_PALETTE = [
  "bg-blue-500/15 text-blue-700 ring-blue-500/30 dark:text-blue-200",
  "bg-emerald-500/15 text-emerald-700 ring-emerald-500/30 dark:text-emerald-200",
  "bg-amber-500/20 text-amber-700 ring-amber-500/30 dark:text-amber-200",
  "bg-violet-500/15 text-violet-700 ring-violet-500/30 dark:text-violet-200",
  "bg-rose-500/15 text-rose-700 ring-rose-500/30 dark:text-rose-200",
  "bg-cyan-500/15 text-cyan-700 ring-cyan-500/30 dark:text-cyan-200",
  "bg-fuchsia-500/15 text-fuchsia-700 ring-fuchsia-500/30 dark:text-fuchsia-200",
  "bg-teal-500/15 text-teal-700 ring-teal-500/30 dark:text-teal-200",
];

function memberColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash |= 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

// Usage
<Avatar className="h-7 w-7 ring-0">
  <AvatarImage src={user.image ?? undefined} />
  <AvatarFallback className={`text-[10px] font-semibold ring-1 ring-inset ${memberColor(user.id)}`}>
    {getInitials(user.name)}
  </AvatarFallback>
</Avatar>
```

Avatar stacks (overlapping): `border-2 border-card` and negative `marginLeft: -8px` from index 1 onward. The "+N" overflow uses `bg-muted/70 text-muted-foreground`.

---

## 6. Three-tier progress bar

For *any* progress visualization. Color encodes phase, width encodes value.

```tsx
function progressColors(progress: number) {
  if (progress === 100) return {
    fill: "from-emerald-500/80 to-emerald-400",
    text: "text-emerald-500 dark:text-emerald-400",
  };
  if (progress >= 60) return {
    fill: "from-cyan-500/75 to-cyan-400",
    text: "text-cyan-600 dark:text-cyan-300",
  };
  return {
    fill: "from-primary/70 to-primary",
    text: "text-foreground/85",
  };
}

// Render
<div className="flex flex-col items-end gap-1.5 ml-auto">
  <span className={`text-[10.5px] font-semibold tabular-nums tracking-[0.04em] ${text}`}>
    {progress}%
  </span>
  <div className="h-[5px] w-full rounded-full bg-muted-foreground/15 overflow-hidden ring-1 ring-inset ring-foreground/[0.03]">
    <div
      className={`h-full rounded-full bg-gradient-to-r ${fill} transition-[width] duration-500 ease-out`}
      style={{ width: `${progress}%` }}
    />
  </div>
</div>
```

Bar height options:
- `h-[3px]` — micro / list rows (workload distribution)
- `h-[5px]` — standard (table rows, progress cells)
- `h-1.5` (6px) — pipeline funnel / wider bars
- `h-2` (8px) — segmented bars taking full row width

---

## 7. Modern data table

When you need a table, follow the projects-table chrome:

```tsx
<div className={[
  "relative isolate overflow-hidden rounded-2xl",
  "ring-1 ring-border/70 dark:ring-foreground/[0.08]",
  "bg-gradient-to-b from-primary/[0.04] via-card to-card",
  "dark:from-[oklch(0.17_0.05_248)] dark:via-[oklch(0.15_0.048_248)] dark:to-[oklch(0.135_0.046_248)]",
  "shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)]",
  "dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]",
].join(" ")}>
  {/* Top accent + corner glows (same as PulseCard) */}

  <Table>
    {/* Header: subtle gradient + hairline column dividers */}
    <TableHeader>
      <TableRow className="relative bg-gradient-to-b from-primary/[0.05] via-muted/30 to-transparent hover:bg-transparent border-b border-border/50 [&_th]:h-11 [&_th+th]:border-l [&_th+th]:border-foreground/[0.04]">
        {/* Header cells use text-[11px] uppercase tracking-[0.08em] text-muted-foreground */}
      </TableRow>
    </TableHeader>

    {/* Body: uniform row height, hover tint, left-edge primary indicator on hover */}
    <TableBody>
      {rows.map((row) => (
        <TableRow
          key={row.id}
          className="group relative h-[68px] border-b border-border/30 last:border-0 transition-colors hover:bg-muted/30 after:content-[''] after:absolute after:left-0 after:top-1.5 after:bottom-1.5 after:w-[2px] after:rounded-r-full after:bg-gradient-to-b after:from-primary/0 after:via-primary after:to-primary/0 after:opacity-0 after:transition-opacity after:duration-300 hover:after:opacity-100 after:pointer-events-none after:z-[1]"
        >
          {/* First cell: Link with ::before pseudo spans the whole row for click target */}
          <TableCell>
            <Link
              href={...}
              className="block min-w-0 max-w-[320px] before:absolute before:inset-0 before:content-[''] before:cursor-pointer"
            >
              {/* Use truncate, NOT line-clamp-1, for stable height */}
              <span className="block text-[13.5px] font-semibold truncate leading-tight group-hover:text-primary transition-colors">{row.name}</span>
              <span className="mt-1 block text-[11.5px] truncate leading-tight text-muted-foreground">{row.description || "—"}</span>
            </Link>
          </TableCell>

          {/* Cells with interactive children (dropdowns, menus) need relative z-10 to escape the row-link overlay */}
          <TableCell className="relative z-10">
            <DropdownMenu>...</DropdownMenu>
          </TableCell>
        </TableRow>
      ))}
    </TableBody>
  </Table>
</div>
```

### Table rules
- **Always pin row height** (e.g., `h-[68px]`) to prevent jumpy rendering
- **Use `truncate`** for stable single-line text — `line-clamp-1` is less deterministic
- **Header column dividers ONLY** (`[&_th+th]:border-l`) — body cells stay airy, no Excel cage
- **No zebra striping** — hover tint is enough
- **Whole row clickable** via `::before` overlay on the first-cell link; interactive cells get `relative z-10`
- **Cap multi-tag columns** at 2 visible + `+N` overflow chip with `title=""` for full list
- **Right-align numeric columns** — progress, dates, counts

---

## 8. Top-N attention list (compact ranked card)

For "top 5 X" lists (overdue projects, urgent projects, leaderboards):

```tsx
<ul className="-mx-2 divide-y divide-border/30">
  {rows.map((r, idx) => (
    <li key={r.id}>
      <Link href={...} className="group flex items-center gap-3 px-2 py-2.5 rounded-md hover:bg-muted/40 transition-colors">
        <span className="text-xs font-semibold tabular-nums text-muted-foreground w-4">
          {idx + 1}
        </span>
        <Avatar className="h-7 w-7 ring-0">{/* per-id color */}</Avatar>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold truncate group-hover:text-primary transition-colors leading-tight">
            {r.name}
          </p>
          <p className="text-[10.5px] text-muted-foreground truncate leading-tight mt-0.5">
            {r.subtext}
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ring-1 ring-inset bg-{semantic}-500/12 text-{semantic}-600 dark:text-{semantic}-300 ring-{semantic}-500/25">
          {r.count}
        </span>
      </Link>
    </li>
  ))}
</ul>
```

---

## 9. Interactive chart (sparkline with hover)

Pattern from the Throughput card. Use this for any time-series visualization.

```tsx
const W = 480, H = 90, PAD_X = 8, PAD_Y = 8;
const innerW = W - PAD_X * 2, innerH = H - PAD_Y * 2;
const max = Math.max(...buckets.map((b) => b.count), 1);
const stepX = buckets.length > 1 ? innerW / (buckets.length - 1) : 0;
const points = buckets.map((b, i) => ({
  x: PAD_X + i * stepX,
  y: PAD_Y + innerH - (b.count / max) * innerH,
  count: b.count,
  iso: b.date,
}));

// Render
<div className="relative">
  <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-[90px] text-primary" onMouseLeave={() => setHoverIdx(null)}>
    <defs>
      <linearGradient id="chart-area" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
        <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
      </linearGradient>
    </defs>

    <path d={areaPath} fill="url(#chart-area)" />
    <path d={linePath} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />

    {/* Hover state: dashed guideline + halo dot */}
    {hovered && (
      <>
        <line x1={hovered.x} x2={hovered.x} y1={PAD_Y} y2={H - PAD_Y} stroke="currentColor" strokeWidth="1" strokeDasharray="2 3" opacity="0.4" />
        <circle cx={hovered.x} cy={hovered.y} r="4" fill="currentColor" />
        <circle cx={hovered.x} cy={hovered.y} r="6" fill="currentColor" fillOpacity="0.2" />
      </>
    )}

    {/* End-cap dot when not hovering */}
    {!hovered && points.length > 0 && (
      <circle cx={points.at(-1).x} cy={points.at(-1).y} r="2.5" fill="currentColor" />
    )}

    {/* Invisible hit zones — one per data point, full height */}
    {points.map((p, i) => {
      const w = innerW / buckets.length;
      const x = PAD_X + i * stepX - w / 2;
      return (
        <rect key={p.iso} x={Math.max(0, x)} y={0} width={w} height={H} fill="transparent" onMouseEnter={() => setHoverIdx(i)} className="cursor-crosshair" />
      );
    })}
  </svg>

  {/* Floating tooltip — bg-card with backdrop-blur for legibility */}
  {hovered && (
    <div
      className="pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-lg bg-card/95 backdrop-blur-sm ring-1 ring-border/60 shadow-lg px-2.5 py-1.5 z-10 dark:bg-[oklch(0.18_0.05_248)/0.95]"
      style={{ left: `${(hovered.x / W) * 100}%`, top: `calc(${(hovered.y / H) * 100}% - 8px)` }}
    >
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
        {formatBucketDate(hovered.iso)}
      </p>
      <p className="text-[15px] font-bold tabular-nums tracking-tight leading-tight">
        {hovered.count} <span className="text-[10.5px] font-medium text-muted-foreground">tasks</span>
      </p>
    </div>
  )}
</div>
```

Don't use a charting library for simple cases — the SVG approach is cheaper and matches the aesthetic.

---

## 10. Trend indicator pill

For "+12% vs last week" type readouts:

```tsx
<span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ring-1 ring-inset ${
  trending
    ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25"
    : "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25"
}`}>
  {trending ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
  {trending ? "+" : ""}{deltaPct}% vs {prevLabel}
</span>
```

---

## 11. Typography scale

| Use | Class |
|--|--|
| Page title | `text-[28px] sm:text-[32px] font-bold tracking-tight` |
| Section eyebrow | `text-[11px] font-medium uppercase tracking-[0.14em] text-primary` |
| Card title | `text-[15px] font-semibold tracking-tight` |
| Card subtitle / context | `text-[11px] text-muted-foreground` |
| Body / row primary | `text-[13–13.5px] font-semibold` (titles in lists) |
| Body / row secondary | `text-[11–11.5px] text-muted-foreground` |
| Microcopy / meta | `text-xs text-muted-foreground` |
| Big stat number | `text-[28px] font-bold tabular-nums tracking-tight` |
| Stat % readout | `text-[10.5px] font-semibold tabular-nums tracking-[0.04em]` |
| Header column labels | `text-[11px] uppercase tracking-[0.08em] text-muted-foreground` |

**Always use `tabular-nums`** for any digit. **Always use `tracking-tight`** for headings and bold numerics.

> **Contrast guardrail:** Never stack opacity on `text-muted-foreground` (e.g. `/70`, `/60`). The token is calibrated for WCAG AA contrast on card surfaces. Opacity modifiers re-introduce the contrast problem. Smallest permitted text is `text-xs text-muted-foreground` unmodified.

---

## 12. Dark/light theme adaptation

Don't use `bg-white` / `bg-black` / hex literals. Always use tokens.

### Theme tokens (oklch)
- Light bg: `--background: oklch(0.99 0 0)` (near-white, zero chroma)
- Light card: `--card: oklch(1 0 0)` (pure white)
- Dark bg: `--background: oklch(0.115 0.045 248)` (deep navy)
- Dark card: `--card: oklch(0.155 0.050 248)` (slightly lighter navy)

### Surface ladder (dark)
For premium cards that need elevation above `--card`, use these explicit oklch stops:
- Top of gradient: `oklch(0.17 0.05 248)`
- Middle: `oklch(0.15 0.048 248)`
- Bottom (blends into canvas): `oklch(0.135 0.046 248)`

These match the `--card` family but ladder visibly distinct.

### Dual-tone color classes
Don't use single-tone colors that work in only one theme. Use the dual-tone pattern:

```
text-blue-700 dark:text-blue-200    ← initials, semantic numbers
text-blue-600 dark:text-blue-300    ← body emphasis (status text)
bg-blue-500/15                      ← chip background (single value works both modes)
ring-blue-500/30                    ← chip ring (single value works)
```

### Shadow per theme
Dark shadows can be heavy (`oklch(0/0.5)`); light shadows must be soft (`oklch(0/0.10)`). Always split:

```
shadow-[<light-shadow>] dark:shadow-[<dark-shadow>]
```

### Light-mode atmosphere guard
`globals.css` already dims `blur-3xl` corner glows in light mode. Don't fight it. Don't add `body::before` blue radials.

### Forbidden
- `rgba(255, 255, 255, X)` — disappears in light mode. Use `bg-foreground/X` or `bg-card/X`.
- Hardcoded hex/`rgb` for theme-aware UI
- `text-{color}-300` without a `text-{color}-700` light variant — initials become unreadable on light bg

---

## 13. Spacing rhythm

- Card padding: `p-5`
- Section header gap: `gap-2.5` (icon to title), `gap-3` (header to action), `mb-4` (header to content)
- List rows: `py-2.5 px-2` for ranked / compact lists
- Table rows: `py-4 pl-5` with `h-[68px]` pinned
- Card-to-card vertical gap: `gap-4` in grids, `space-y-6` in stacked sections
- Page outer padding: `p-4 sm:p-6 lg:p-8`, max width `max-w-[1400px]`

---

## 13.5 Alignment & layout consistency (READ EVERY TIME)

**The #1 recurring complaint. Alignment is not optional polish — it is a correctness requirement. Check every item below before reporting any UI done.**

### One content column — shared left AND right edges
- Within a single view (page, or a detail/tabbed surface), **every stacked block shares the same horizontal bounds**: header, stat row, tabs, and *every* tab body start at the same left edge and end at the same right edge.
- **Never mix a full-width sibling with a narrow `max-w-*` sibling in the same column.** A full-width header above a `max-w-2xl` form is the classic misalignment — the right edges don't line up and the page looks broken. Either the whole column is full-width, or wrap the *entire* view (header included) in one shared `max-w-*` wrapper.
- If a form would be too wide to read at full width, **fill the width with a responsive grid** (`grid gap-4 lg:grid-cols-2 items-start`) rather than shrinking one lonely column. Content reaches the right edge; readability stays.

### Rows line up
- Cards/tiles in a row: one `grid` with equal `gap`, equal heights (`items-stretch` default). Don't hand-place tiles of different widths.
- Label ↔ control rows: vertically center (`flex items-center justify-between`); the control column right-aligns consistently across every row in the group.
- Icon + text: `inline-flex items-center gap-*` so the icon baseline matches the text — never let an icon sit high or low.
- Numeric columns: right-align + `tabular-nums` so digits line up.

### Action bars never overlap content
- **Do not use `sticky bottom-0` on a bare button** — it floats on top of the form beneath it. If an action must stick, make it a real bar: solid `bg-background/95 backdrop-blur border-t border-border/60 -mx-* px-* py-3`, so content scrolls *under a surface*, not under a naked button. Otherwise use a normal end-of-form footer row (`flex justify-end pt-2`).

### Consistent width token
- Page outer wrapper: `max-w-[1440px] p-4 sm:p-6 lg:p-8` (matches the GBP/analytics pages). A drill-in detail inside it inherits that width — don't re-cap it narrower unless the *whole* detail is capped together.

---

## 14. Verification checklist

Before reporting any UI change as done:

1. ☐ Run `npx tsc --noEmit` — no errors
2. ☐ Open the page in browser via `npm run dev`
3. ☐ Test in **dark mode** — corner glows visible, surface lifts above canvas, no flat patches
4. ☐ Test in **light mode** — chips legible, no `rgba(255...)` whites, shadows aren't oppressive
5. ☐ Hover all interactive elements — row indicators slide in, tooltips position correctly
6. ☐ Check truncation — long names/descriptions don't wrap
7. ☐ Confirm row heights are uniform if it's a table
8. ☐ Numbers use `tabular-nums` everywhere
9. ☐ **Alignment (§13.5): all blocks share the same left+right edges; no full-width-vs-narrow mismatch; no `sticky` button overlapping content; rows and tiles line up**

---

## 15. Reference implementations

When in doubt, read these files:

- **Premium table chrome + status chip + 3-tier progress + per-id avatar palette + row-spanning click target**:
  [`src/components/project/projects-table.tsx`](../src/components/project/projects-table.tsx)

- **PulseCard wrapper + section header + ranked attention list + interactive sparkline + segmented toggle + workload bars + pipeline funnel**:
  [`src/components/dashboard/company-pulse.tsx`](../src/components/dashboard/company-pulse.tsx)

- **Stat cards with luminous corner accents + page eyebrow + dashboard layout**:
  [`src/app/(dashboard)/dashboard/page.tsx`](../src/app/(dashboard)/dashboard/page.tsx)

These are the canonical examples. Match their patterns exactly when adding similar surfaces.
