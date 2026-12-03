// Portal date windows. No server imports: client components (the toggles) use this.

export type PortalWindow = "7d" | "30d" | "mtd";

export const PORTAL_WINDOW_LABEL: Record<PortalWindow, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  mtd: "Month to date",
};

export function parsePortalWindow(v: string | undefined | null): PortalWindow {
  return v === "7d" || v === "mtd" ? v : "30d";
}
