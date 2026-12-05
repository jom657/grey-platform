import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { PortalKpiStrip } from "./PortalKpiStrip";
import type { PortalClientAnalytics, PortalWindow } from "@/lib/portal/analytics";
import type { PlatformLinks } from "@/lib/analytics/types";

// A client's analytics at a glance on the agency's client page: the headline
// numbers and which sources are linked. The charts and per-source detail live
// on the Analytics page (one place for the detail), linked from here.

type SourceState = "connected" | "not_connected" | "not_available";

export const SUMMARY_SOURCES: { label: string; state: (l: PlatformLinks) => SourceState }[] = [
  { label: "Search Console", state: (l) => (l.gsc ? "connected" : "not_connected") },
  { label: "Google Analytics 4", state: (l) => (l.ga ? "connected" : "not_connected") },
  { label: "Google Ads", state: (l) => (l.googleAds ? "connected" : "not_connected") },
  { label: "Local Services Ads", state: (l) => (l.lsa ? "connected" : "not_connected") },
  { label: "Business Profile", state: (l) => (l.gbp ? "connected" : "not_connected") },
  { label: "Facebook Ads", state: (l) => (l.fb ? "connected" : "not_connected") },
  { label: "HighLevel", state: () => "not_available" },
  { label: "CallRail", state: () => "not_available" },
];

const DOT: Record<SourceState, string> = {
  connected: "bg-emerald-500",
  not_connected: "bg-muted-foreground/40",
  not_available: "bg-amber-500",
};

const STATE_TEXT: Record<SourceState, string> = {
  connected: "Connected",
  not_connected: "Not connected",
  not_available: "Not available yet",
};

export function analyticsHref(clientId: string, window: PortalWindow): string {
  const q = new URLSearchParams({ clientId });
  if (window !== "30d") q.set("window", window);
  return `/portal/analytics?${q.toString()}`;
}

export function PortalClientSummary({ clientId, data }: { clientId: string; data: PortalClientAnalytics }) {
  const rows = SUMMARY_SOURCES.map((s) => ({ label: s.label, state: s.state(data.links) }));
  return (
    <div className="space-y-4">
      <PortalKpiStrip kpis={data.kpis} />
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl border border-border/60 bg-card px-5 py-3">
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground" aria-label="Data sources">
          {rows.map((r) => (
            <li key={r.label} className="inline-flex items-center gap-1.5" title={STATE_TEXT[r.state]}>
              <span className={`h-1.5 w-1.5 rounded-full ${DOT[r.state]}`} aria-hidden />
              <span className={r.state === "connected" ? "text-foreground" : undefined}>{r.label}</span>
              <span className="sr-only">: {STATE_TEXT[r.state]}</span>
            </li>
          ))}
        </ul>
        <Link
          href={analyticsHref(clientId, data.window)}
          className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        >
          Open in Analytics
          <ArrowUpRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}
