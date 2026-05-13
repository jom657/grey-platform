// Light-mode chrome — Tailwind classes (unchanged from the app's original
// design). Dark-mode chrome lives entirely in globals.css under the
// `.analytics-card-elevated` / `.analytics-card-container` CSS hooks so we
// can paint the SEO Command Dashboard's exact `.metric-card` recipe (hex
// values, 22px backdrop blur, deep shadow) without any token translation.
//
// The top-accent line and per-card corner glow have been removed — neither
// exists on the reference's `.metric-card`, and they were causing the
// "highlight that shouldn't be there" the user flagged.

// Reference's `.metric-card` has no `isolate` and no `overflow-hidden` —
// keep them off so backdrop-filter can properly composite against the
// canvas's radial glow stack.
const ELEVATED_CHROME_LIGHT = [
  "relative rounded-[8px] p-4 md:p-5",
  "ring-1 ring-border/70 bg-gradient-to-b from-primary/[0.04] via-card to-card",
  "shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)]",
].join(" ");

const CONTAINER_CHROME_LIGHT = [
  "relative rounded-[8px] p-4 md:p-5",
  "ring-1 ring-border",
].join(" ");

export type AnalyticsAccent =
  | "primary"
  | "accent"
  | "emerald"
  | "amber"
  | "rose"
  | "sky";

export type AnalyticsCardVariant = "elevated" | "container";

/**
 * Analytics card chrome — direct port of the SEO Command Dashboard sample.
 * - `elevated` (default): the reference's `.panel` / `.metric-card` recipe.
 *   Glassy teal-tinted gradient over translucent navy with a deep shadow.
 * - `container`: outline-only frame for cards that contain sub-cards.
 *
 * The `accent` prop is kept for API compat but the reference uses uniform
 * chrome across all cards — variety comes from data, not per-card hues.
 */
export function AnalyticsCard({
  children,
  className,
  variant = "elevated",
}: {
  children: React.ReactNode;
  className?: string;
  /** Retained for API compat; the reference uses uniform card chrome. */
  accent?: AnalyticsAccent;
  variant?: AnalyticsCardVariant;
}) {
  const lightChrome =
    variant === "container" ? CONTAINER_CHROME_LIGHT : ELEVATED_CHROME_LIGHT;
  const darkHook =
    variant === "container" ? "analytics-card-container" : "analytics-card-elevated";
  return (
    <div className={`${lightChrome} ${darkHook}${className ? ` ${className}` : ""}`}>
      <div className="relative">{children}</div>
    </div>
  );
}
