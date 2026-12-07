"use client";

// The body of the client's Analytics view: the agency's own one-client components, fed the data the
// page loaded, in their client-facing mode. A client component because the source views take the
// source registry's icons, which can't cross from a server component.
import { Phone } from "lucide-react";
import { OneClientBody } from "@/components/analytics/overview/OverviewOneClient";
import { SOURCE_BY_ID, type SourceMeta } from "@/components/analytics/source-registry";
import { CallsView } from "@/components/analytics/source-views/CallsView";
import { FacebookAdsView } from "@/components/analytics/source-views/FacebookAdsView";
import { GaView } from "@/components/analytics/source-views/GaView";
import { GbpView } from "@/components/analytics/source-views/GbpView";
import { GhlView } from "@/components/analytics/source-views/GhlView";
import { GoogleAdsView } from "@/components/analytics/source-views/GoogleAdsView";
import { GscView } from "@/components/analytics/source-views/GscView";
import { LsaView } from "@/components/analytics/source-views/LsaView";
import { MapGridDetail } from "@/components/map-grids/MapGridDetail";
import { MapGridSummary } from "@/components/map-grids/MapGridSummary";
import { CLIENT_SOURCE_LABELS } from "./client-sources";
import type { ClientSource } from "./views";
import type { ClientLiveAnalytics } from "@/lib/reports/live-analytics";

/** The registry entry with the client's label (the header names the source the same as its tab). */
function metaFor(source: Exclude<ClientSource, "overview" | "map">): SourceMeta {
  const label = CLIENT_SOURCE_LABELS[source];
  if (source === "calls") return { ...SOURCE_BY_ID.ghl, label, Icon: Phone, openInUrl: undefined };
  return { ...SOURCE_BY_ID[source], label, openInUrl: undefined };
}

export function ClientAnalyticsBody({
  data,
  source,
  mapHref,
}: {
  data: ClientLiveAnalytics;
  source: ClientSource;
  /** The Map Tracker tab's link, for the Overview summary; none (the PDF) leaves the summary out. */
  mapHref?: string;
}) {
  const { detailed } = data;
  if (source === "overview") {
    return (
      <>
        <OneClientBody clientFacing kpis={data.kpis} detailed={detailed} windowLabel={data.windowLabel} highlights={data.highlights} links={data.links} />
        {mapHref && <MapGridSummary grids={data.mapGrids} more={{ href: mapHref }} className="an-card" />}
      </>
    );
  }
  if (source === "map") {
    return (
      <section className="an-card min-w-0">
        <h2 className="text-lg font-semibold text-foreground">{CLIENT_SOURCE_LABELS.map}</h2>
        <p className="mb-3 text-sm text-muted-foreground">How you rank on Google Maps around each location, latest scan vs the first</p>
        <MapGridDetail grids={data.mapGrids} />
      </section>
    );
  }
  const meta = metaFor(source);
  switch (source) {
    case "gsc":
      return <GscView clientFacing data={detailed.gsc} meta={meta} />;
    case "ga":
      return <GaView clientFacing data={detailed.ga} meta={meta} />;
    case "gbp":
      return <GbpView clientFacing data={detailed.gbp} meta={meta} />;
    case "google":
      return <GoogleAdsView clientFacing data={detailed.googleAds} meta={meta} />;
    case "fb":
      return <FacebookAdsView clientFacing data={detailed.fbAds} meta={meta} />;
    case "lsa":
      // No live LSA panel on the client's link: an empty id list hides it.
      return <LsaView clientFacing data={{ ...detailed.lsa, customerIds: [] }} meta={meta} />;
    case "calls":
      return <CallsView clientFacing data={detailed.ghlCalls} meta={meta} />;
    case "ghl":
      return <GhlView clientFacing forms={detailed.ghlForms} calls={detailed.ghlCalls} opportunities={null} meta={meta} />;
  }
}
