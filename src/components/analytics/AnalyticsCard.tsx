import { cn } from "@/lib/utils";

// Chrome class strings — joined as plain template literals and NEVER passed
// through `cn()`. tailwind-merge silently dedupes `dark:bg-card` against
// `dark:bg-gradient-to-b` (both touch "background") and strips the base color,
// which would make the gradient render over a transparent canvas. Dashboard's
// page.tsx uses the same template-literal trick for its PULSE_SURFACE.

// "elevated" — full lifted PulseCard surface. Use for standalone cards
// (KPI tiles, the leads sparkline card, etc.).
const ELEVATED_CHROME = [
  "relative isolate overflow-hidden rounded-2xl p-4 md:p-5",
  "ring-1 ring-border/70 dark:ring-foreground/[0.08]",
  "bg-gradient-to-b from-primary/[0.04] via-card to-card",
  "dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015]",
  "shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)]",
  "dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]",
].join(" ");

// "container" — outline frame. No background fill, just a stronger edge ring
// + the per-accent top line + corner glow. Use for cards that *contain*
// sub-cards: each inner tile becomes the lifted surface so we never stack
// lift-on-lift. Inspired by Notion's section blocks and Linear's data views.
const CONTAINER_CHROME = [
  "relative isolate overflow-hidden rounded-2xl p-4 md:p-5",
  // Stronger ring than `elevated` so the frame is clearly visible on the
  // bare canvas. Sub-cards inside provide the actual lift.
  "ring-1 ring-border dark:ring-foreground/[0.14]",
  // No bg — canvas shows through. The ring is the boundary.
].join(" ");

export type AnalyticsAccent =
  | "primary"
  | "accent"
  | "emerald"
  | "amber"
  | "rose"
  | "sky";

export type AnalyticsCardVariant = "elevated" | "container";

// Per-card identity is kept but heavily muted — modern dashboards (Linear,
// Stripe) whisper their accents instead of shouting them. The semantic color
// is still present so each card carries an identity, but it no longer
// competes with chips, badges, and data inside the card body.
const ACCENT_LINE: Record<AnalyticsAccent, string> = {
  primary: "via-primary/40",
  accent: "via-accent/40",
  emerald: "via-emerald-500/40",
  amber: "via-amber-500/40",
  rose: "via-rose-500/40",
  sky: "via-sky-500/40",
};

const ACCENT_GLOW: Record<AnalyticsAccent, string> = {
  primary: "bg-primary/[0.06] dark:bg-primary/[0.08]",
  accent: "bg-accent/[0.06] dark:bg-accent/[0.08]",
  emerald: "bg-emerald-500/[0.06] dark:bg-emerald-500/[0.07]",
  amber: "bg-amber-500/[0.06] dark:bg-amber-500/[0.07]",
  rose: "bg-rose-500/[0.06] dark:bg-rose-500/[0.07]",
  sky: "bg-sky-500/[0.06] dark:bg-sky-500/[0.07]",
};

/**
 * Premium analytics card chrome. Two variants:
 * - `elevated` (default): full lifted PulseCard surface — use for standalone
 *   stat cards with no inner sub-cards.
 * - `container`: outline frame with no background fill — use whenever the
 *   card *contains* sub-cards (MetricTile grids, breakdown boxes, etc.).
 *   This prevents the monolithic "card-on-card" look.
 */
export function AnalyticsCard({
  children,
  className,
  accent = "primary",
  variant = "elevated",
}: {
  children: React.ReactNode;
  className?: string;
  accent?: AnalyticsAccent;
  variant?: AnalyticsCardVariant;
}) {
  const chrome = variant === "container" ? CONTAINER_CHROME : ELEVATED_CHROME;
  return (
    <div
      className={`${chrome}${className ? ` ${className}` : ""}`}
    >
      {/* Per-card semantic top accent line */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent to-transparent",
          ACCENT_LINE[accent]
        )}
      />
      {/* Per-card semantic corner glow */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full blur-3xl",
          ACCENT_GLOW[accent]
        )}
      />
      <div className="relative">{children}</div>
    </div>
  );
}
