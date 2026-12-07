---
paths:
  - "src/components/**/*.tsx"
  - "src/app/**/*.tsx"
  - "src/app/globals.css"
---

# UI / theming conventions

The app supports both **dark mode** (primary aesthetic) and **light mode** (neutral whites). Always design and verify in both.

> **For new UI work, read [`docs/ui-patterns.md`](docs/ui-patterns.md) first.** It documents the full design system. **Match these patterns when adding any new surface so the app stays cohesive.**

## App canvas theme (dark mode — applies to every dashboard page)

The dashboard `<main>` carries an `app-canvas` class (`src/app/(dashboard)/layout.tsx`). In dark mode this class:
1. Paints the **SEO Command Dashboard atmosphere** — corner radial glows (teal top-left, navy top-right, soft amber center) + a faint grid texture, both painted on `body::before` / `body::after` with `position: fixed` so they stay anchored to the viewport as you scroll. (Painted on body pseudos, not on `<main>`, so they never create a containing block for `position: fixed` descendants — which would break the floating AI button's right-side anchor.)
2. **Redefines the shadcn design tokens** (`--background`, `--card`, `--foreground`, `--primary`, `--border`, etc.) to the reference's exact hex values: `#05070b` canvas, `#0b1118` card, `#18cfe3` teal primary, `#173d73` navy secondary, `rgba(220,226,222,0.12)` hairline border. **Every Tailwind utility used by child components (`bg-card`, `border-border/60`, `text-foreground/[0.08]`) automatically inherits the palette.**
3. Provides component class hooks (all rules live in `globals.css` under `.dark .app-canvas` or `.dark .sidebar-panel`):
   - `.analytics-card-elevated` — full lifted panel (KPI tiles, hero cards). Reference's `.metric-card` recipe: 150° teal→white gradient over translucent navy, 8px radius, hairline border, 22px backdrop blur, deep shadow.
   - `.analytics-card-container` — same chrome as `elevated`, used for cards that contain sub-cards.
   - `.analytics-subcard` — inner sub-card (metric tiles, chart wraps, breakdown boxes). Reference's `.data-card` recipe.
   - `[data-slot="card"]` — every shadcn `<Card>` inside scope picks up the panel chrome automatically.
   - `table` / `thead` / `tbody` — reference's uppercase headers + hairline row dividers + `rgba(255,255,255,0.04)` hover.
   - `input` / `select` / `textarea` — reference's translucent panel inputs.
   - `.sidebar-panel` — left-rail chrome (see "Sidebar / left rail" below).
   - `.sidebar-active-highlight` — active nav item highlight (teal→navy gradient + inset glow + teal hairline border).
   - `.brand-mark` — glowing logo plate (teal radial backdrop + outer halo + inner highlight ring).

**New features / pages get the theme for free** — they're mounted inside `(dashboard)/layout.tsx` which already wraps `<main>` with `app-canvas`. To make a card lift like the reference, use `AnalyticsCard` (`src/components/analytics/AnalyticsCard.tsx`) or any shadcn `<Card>` and it inherits automatically. For inner sub-cards (metric tiles, breakdown boxes), apply the `analytics-subcard` class.

Light mode is **untouched** — the override only fires inside `.dark .app-canvas` / `.dark .sidebar-panel`. Existing light-mode card chrome (PulseCard, etc.) continues to work as documented in `docs/ui-patterns.md`.

**Charts**: `AreaSparkline` and `DualLineChart` in `src/components/analytics/charts.tsx` ship smooth Catmull-Rom curves + an SVG Gaussian-blur glow filter for the reference's luminous line look. Default `height` is 380px for area charts so the 3:1 reference aspect ratio holds on wide containers.

## Sidebar / left rail

The dashboard layout (`src/app/(dashboard)/layout.tsx`) places the `<Sidebar />` as a **full-viewport-height left rail** — sibling of `(Navbar + main)`, not stacked below the navbar. The sidebar's own header (brand + collapse button) sits flush with the top of the screen at `h-14`, matching the navbar's height to its right.

- **Brand lives in the sidebar header.** Expanded: glowing 44px logo plate + "MagnetOS" wordmark + collapse button. Collapsed (52px wide rail): 34px logo plate stays visible (clickable → `/dashboard`), with the expand button on a short row beneath it. The mobile drawer mirrors the expanded brand at the top. **The navbar no longer carries the brand** — moving it preserves visual hierarchy and lets the sidebar own the chrome.
- **Panel chrome** (`.dark .sidebar-panel`): near-black `#05070b` base + 180° gradient `linear-gradient(rgba(5,9,14,.95), rgba(8,13,17,.92))`, `blur(20px)` backdrop, and `inset -1px 0 0 rgba(24,207,227,.08)` teal inner edge on the right.
- **Active nav highlight** (`.dark .sidebar-panel .sidebar-active-highlight`): teal→navy gradient `linear-gradient(90deg, rgba(24,207,227,.14), rgba(23,61,115,.22))` + `inset 0 0 16px rgba(24,207,227,.10)` glow + `rgba(24,207,227,.28)` 1px border. Every nav row carries `border border-transparent` as a base so the highlight border paints without layout shift. Hover on non-active rows gets a softer version of the same gradient.
- **Brand mark glow** (`.dark .sidebar-panel .brand-mark`): teal radial backdrop `radial-gradient(circle at 50% 50%, rgba(24,207,227,.22), rgba(5,7,11,.94) 70%)` + outer `0 0 20px rgba(24,207,227,.22)` halo + inner `inset 0 0 14px rgba(220,226,222,.08)` highlight. Scoped to `.dark .sidebar-panel` — landing/auth surfaces stay unaffected. The `BrandLogo` component takes a `markPx` prop so callers can size the mark independently of the wordmark.

## Color tokens (Tailwind v4 `@theme inline` in `src/app/globals.css`)
- All theme colors are `oklch`. CSS variable-based — never hardcode hex / `rgb` / `rgba` values for theme-aware UI.
- Dark `--background`: `oklch(0.115 0.045 248)` (deep navy). Light `--background`: `oklch(0.99 0 0)` (pure neutral white, zero chroma).
- Use semantic tokens: `text-foreground`, `text-muted-foreground`, `bg-background`, `bg-card`, `bg-muted`, `border-border`, `text-primary`, `text-accent`, `text-destructive`.
- For relative colors / opacity: `oklch(from var(--primary) l c h / 0.16)` is the pattern, or Tailwind's slash syntax `bg-primary/12`.
- **NEVER** use `rgba(255, 255, 255, X)` — it disappears in light mode. Use `text-foreground/X` or `bg-card/X` instead.

## Brand & gradient
- `.bg-brand-gradient`, `.text-brand-gradient`, `.border-brand-gradient` are defined in `globals.css` for primary CTAs and accent text.
- Sparkles icon (`Sparkles` from lucide) signals AI / agents context — used as eyebrow before titles and on built-in assistant indicators.

## Typography
- **Plus Jakarta Sans** (`next/font/local`, weights 400-800). Loaded in `src/app/layout.tsx` from the files in `src/app/fonts/`. Don't go back to `next/font/google`: a failed font download fails the whole Railway build.
- Body: 13–14 px. Section headers: 15–16 px, `font-semibold tracking-tight`. Page titles: 24–30 px `font-bold`.
- Tabular numbers (`tabular-nums`) on all numeric stats / counters.

## Component patterns
- **Cards**: `rounded-2xl border border-border/60 py-6 shadow-xs` (default in `src/components/ui/card.tsx`). Use `!py-0` when controlling padding inside the card body.
- **Header pattern**: icon chip (`h-9 w-9 sm:h-11 sm:w-11 rounded-xl bg-X/12 ring-1 ring-inset ring-X/20`) + sparkles-eyebrow uppercase tracking-wide label + title + subtitle.
- **Stat cards**: corner glow (`pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full blur-3xl opacity-50 bg-X/15`) + ArrowRight on hover when card is a link.
- **Chips / pills / badges**: `bg-X/12 text-X ring-1 ring-inset ring-X/25`. Semantic color map:
  - `primary` (electric blue) — neutral / agent / RAG
  - `emerald` — success / active / conversations / cost
  - `amber` — warnings / tools / tokens
  - `rose` — destructive / memory / forbidden
  - `accent` — knowledge base / RAG / docs
  - `sky` — preferences
- **Section header pattern (cards w/ inner header)**: small icon chip + title + optional pill (e.g. "6 active") + secondary muted-foreground description on the right.
- **Empty states**: centered icon chip + bold "No X yet" + muted explainer + primary CTA.

## Layout / scroll
- Dashboard shell (`src/app/(dashboard)/layout.tsx`): `<Sidebar>` is a **full-viewport-height left rail** (sibling of navbar+main, not below navbar). `<Navbar>` is `h-14` and sits to the right of the sidebar, above `<main>`. The brand lives **only in the sidebar header** — don't reintroduce it in the navbar.
- `globals.css` has a global `html, body { height: 100%; overflow: hidden; }` rule. The dashboard's `<main className="app-canvas flex-1 overflow-auto">` is the **only** scroll container. Don't add `overflow-auto` on outer page wrappers — anything that needs its own scroll must be a fixed-height sub-container with explicit `min-h-0`.
- Atmosphere (radial glows + grid texture) is painted on `body::before` / `body::after` with `position: fixed`. **Do not paint atmosphere on `<main>`** — `background-attachment: fixed` on a scroll container creates a Chrome compositing context that contains `position: fixed` descendants, which breaks anchored floating elements (FAB, modals).
- Uploads (`/uploads/`) are gitignored. KB docs and skill-test files persist on the Railway container's disk; they're not synced anywhere yet.

## Light vs dark guardrails
- Light-mode atmosphere (`body::before` blue radial) is set to `transparent`. Don't reintroduce.
- Light-mode dims corner blobs via `:root:not(.dark) .pointer-events-none[class*="blur-3xl"] { filter: saturate(0.55) brightness(1.04); }` — keep that rule.
- Sidebar in light mode matches the canvas (`oklch(0.985 0.002 250)`) — Linear-style, not contrasty.
- Logo uses `mix-blend-mode: multiply` + `filter: brightness(0.7) contrast(1.15)` in light, `screen` in dark (`src/components/shared/brand-logo.tsx`). Don't change unless asked.
- For utility pills that should stand off the canvas, use `bg-muted/85 dark:bg-card/40` (different surface per theme).

## Hidden modules

Some MagnetOS areas are hidden from the platform for now (Jom, 2026-12-03), for everyone including ADMIN: Billing and My Plan, the AI Agents pages (`/agents/*`; `/automations` stays), Photos, Video editor, Vault, SEO Utils, Templates (2026-12-08: also the template pickers on new projects and boards, and Apply Template), and the admin pages Departments, GHL integration, API keys and API docs. The registry is `src/lib/platform/modules.ts`; `PLATFORM_ENABLED_MODULES` (comma-separated keys) switches modules back on. Hidden pages answer 404 from `src/proxy.ts`; the sidebar menus come from `buildSidebarNav` (`sidebar-nav.ts`). Client components that link to a hidden page use `useIsHidden()` from `modules-context.tsx` (the dashboard layout provides the enabled keys). A new link to one of these pages must go through the same check. API routes and server actions stay reachable (see the task report); nothing is removed.
