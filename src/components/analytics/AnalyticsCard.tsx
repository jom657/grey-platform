// Analytics card chrome, agencyseo.ai look: a white card (dark: raised grey) with an
// 18px radius, a hairline border and a faint shadow, sitting inside the analytics panel.
// The recipe lives in globals.css as `.an-card`, with light and dark tokens.

export type AnalyticsAccent =
  | "primary"
  | "accent"
  | "emerald"
  | "amber"
  | "rose"
  | "sky";

export type AnalyticsCardVariant = "elevated" | "container";

/**
 * Both variants use the same card; `variant` and `accent` are kept for API compatibility
 * (one look, variety comes from data).
 */
export function AnalyticsCard({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
  /** Kept for API compatibility. */
  accent?: AnalyticsAccent;
  /** Kept for API compatibility. */
  variant?: AnalyticsCardVariant;
}) {
  return <div className={`an-card${className ? ` ${className}` : ""}`}>{children}</div>;
}
