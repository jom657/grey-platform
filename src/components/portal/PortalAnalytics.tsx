"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Unlink } from "lucide-react";
import { SourceTabsBar } from "@/components/analytics/SourceTabsBar";
import { SOURCES, SOURCE_BY_ID, type SourceId, type SourceMeta } from "@/components/analytics/source-registry";
import { GscView } from "@/components/analytics/source-views/GscView";
import { GaView } from "@/components/analytics/source-views/GaView";
import { GoogleAdsView } from "@/components/analytics/source-views/GoogleAdsView";
import { LsaView } from "@/components/analytics/source-views/LsaView";
import { GbpView } from "@/components/analytics/source-views/GbpView";
import { PortalKpiStrip } from "./PortalKpiStrip";
import type { PortalClientAnalytics } from "@/lib/portal/analytics";
import type { PlatformLinks } from "@/lib/analytics/types";

// A client's analytics in the agency portal: Overview + the sources the store
// holds (Search Console, GA4, Google Ads, LSA, Business Profile). Unconnected
// sources say so; HighLevel and CallRail are "not available yet". No team
// widgets (health, AI insight, funnel), no live LSA panel, no "Open in" links.

const PORTAL_TABS = ["overview", "gsc", "ga", "google", "lsa", "gbp"] as const;
type PortalTab = (typeof PORTAL_TABS)[number];
const HIDDEN = new Set<SourceId>(SOURCES.map((s) => s.id).filter((id) => !(PORTAL_TABS as readonly string[]).includes(id)));

const LINK_OF: Record<Exclude<PortalTab, "overview">, keyof PlatformLinks> = {
  gsc: "gsc",
  ga: "ga",
  google: "googleAds",
  lsa: "lsa",
  gbp: "gbp",
};

export function parsePortalTab(v: string | null | undefined): PortalTab {
  return (PORTAL_TABS as readonly string[]).includes(v ?? "") ? (v as PortalTab) : "overview";
}

/** Registry entry without the platform-wide "Open in X" link. */
function metaOf(id: SourceId): SourceMeta {
  const { openInUrl: _drop, ...meta } = SOURCE_BY_ID[id];
  void _drop;
  return meta;
}

function NotConnected({ label }: { label: string }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-border/60 bg-card px-6 py-14 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        <Unlink className="h-5 w-5" />
      </div>
      <p className="mt-3 font-semibold text-foreground">{label} isn&apos;t connected</p>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">
        No {label} account is linked to this client yet, so there&apos;s nothing to show.
      </p>
    </div>
  );
}

const SOURCE_ROWS: { label: string; state: (l: PlatformLinks) => "connected" | "not_connected" | "not_available" }[] = [
  { label: "Search Console", state: (l) => (l.gsc ? "connected" : "not_connected") },
  { label: "Google Analytics 4", state: (l) => (l.ga ? "connected" : "not_connected") },
  { label: "Google Ads", state: (l) => (l.googleAds ? "connected" : "not_connected") },
  { label: "Local Services Ads", state: (l) => (l.lsa ? "connected" : "not_connected") },
  { label: "Business Profile", state: (l) => (l.gbp ? "connected" : "not_connected") },
  // Counted in ad spend; no portal tab of its own.
  { label: "Facebook Ads", state: (l) => (l.fb ? "connected" : "not_connected") },
  { label: "HighLevel", state: () => "not_available" },
  { label: "CallRail", state: () => "not_available" },
];

const STATE_CHIP = {
  connected: { text: "Connected", cls: "bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-400" },
  not_connected: { text: "Not connected", cls: "bg-muted text-muted-foreground ring-border" },
  not_available: { text: "Not available yet", cls: "bg-amber-500/12 text-amber-700 ring-amber-500/25 dark:text-amber-400" },
};

function Overview({ data }: { data: PortalClientAnalytics }) {
  return (
    <div className="space-y-6">
      <PortalKpiStrip kpis={data.kpis} />
      <div className="overflow-hidden rounded-2xl border border-border/60 bg-card">
        <p className="border-b border-border/60 px-5 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Data sources
        </p>
        <ul className="divide-y divide-border/60">
          {SOURCE_ROWS.map((r) => {
            const chip = STATE_CHIP[r.state(data.links)];
            return (
              <li key={r.label} className="flex items-center justify-between px-5 py-3 text-sm">
                <span className="text-foreground">{r.label}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${chip.cls}`}>{chip.text}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export function PortalAnalytics({ data, scopeLabel }: { data: PortalClientAnalytics; scopeLabel: string }) {
  const pathname = usePathname();
  const sp = useSearchParams();
  const active = parsePortalTab(sp.get("source"));

  const onChange = (id: SourceId) => {
    const q = new URLSearchParams(sp.toString());
    if (id === "overview") q.delete("source");
    else q.set("source", id);
    const qs = q.toString();
    // Client-side only: the data for every tab is already here.
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  };

  let body: React.ReactNode;
  if (active === "overview") {
    body = <Overview data={data} />;
  } else if (!data.links[LINK_OF[active]]) {
    body = <NotConnected label={SOURCE_BY_ID[active].label} />;
  } else {
    const meta = metaOf(active);
    const s = data.sections;
    if (active === "gsc" && s.gsc) body = <GscView data={s.gsc} meta={meta} scopeLabel={scopeLabel} />;
    else if (active === "ga" && s.ga) body = <GaView data={s.ga} meta={meta} scopeLabel={scopeLabel} />;
    else if (active === "google" && s.googleAds) body = <GoogleAdsView data={s.googleAds} meta={meta} scopeLabel={scopeLabel} />;
    // customerIds: [] keeps the live LSA panel (a team-only action) off the portal.
    else if (active === "lsa" && s.lsa) body = <LsaView data={{ ...s.lsa, customerIds: [] }} meta={meta} scopeLabel={scopeLabel} />;
    else if (active === "gbp" && s.gbp) body = <GbpView data={s.gbp} meta={meta} scopeLabel={scopeLabel} />;
    else body = <NotConnected label={SOURCE_BY_ID[active].label} />;
  }

  return (
    <div className="analytics-stage space-y-6">
      <SourceTabsBar active={active} onChange={onChange} hiddenIds={HIDDEN} />
      {body}
    </div>
  );
}
