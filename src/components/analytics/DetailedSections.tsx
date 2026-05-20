"use client";

import { useEffect, useState } from "react";
import { Bot, Navigation } from "lucide-react";
import { cn } from "@/lib/utils";
import { FacebookAdsSection } from "./sections/FacebookAdsSection";
import { GoogleAdsSection } from "./sections/GoogleAdsSection";
import { LsaSection } from "./sections/LsaSection";
import { GhlFormsSection } from "./sections/GhlFormsSection";
import { GhlCallsSection } from "./sections/GhlCallsSection";
import { GscSection } from "./sections/GscSection";
import { BingSearchConsoleSection } from "./sections/BingSearchConsoleSection";
import { GaSection } from "./sections/GaSection";
import { LlmTrafficSection } from "./sections/LlmTrafficSection";
import { LocalPresenceSection } from "./sections/LocalPresenceSection";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import type { DetailedAnalytics } from "@/lib/magnet/detailed-types";
import type { LocalPresence, PlatformLinks } from "@/actions/analytics";

type NavItem = {
  id: string;
  label: string;
  /** Either a platform logo URL (preferred) or a lucide icon component. */
  iconUrl?: string;
  Icon?: React.ComponentType<{ className?: string }>;
};

const NAV_BY_ID: Record<string, NavItem> = {
  "fb-ads": { id: "fb-ads", label: "Facebook Ads", iconUrl: PLATFORM_LOGOS.facebookAds.url },
  "google-ads": { id: "google-ads", label: "Google Ads", iconUrl: PLATFORM_LOGOS.googleAds.url },
  lsa: { id: "lsa", label: "Local Service", iconUrl: PLATFORM_LOGOS.lsa.url },
  gsc: { id: "gsc", label: "Search Console", iconUrl: PLATFORM_LOGOS.gsc.url },
  bing: { id: "bing", label: "Bing Search", iconUrl: PLATFORM_LOGOS.bing.url },
  ga: { id: "ga", label: "Analytics (GA)", iconUrl: PLATFORM_LOGOS.ga.url },
  // LLM is a GA-derived sub-report — uses a lucide Bot icon since no
  // platform-branded logo applies (it's a synthetic cross-LLM bucket).
  llm: { id: "llm", label: "LLM Traffic", Icon: Bot },
  local: { id: "local", label: "Local Presence", iconUrl: PLATFORM_LOGOS.geogrid.url },
  "ghl-forms": { id: "ghl-forms", label: "Forms", iconUrl: PLATFORM_LOGOS.ghl.url },
  "ghl-calls": { id: "ghl-calls", label: "Calls", iconUrl: PLATFORM_LOGOS.ghl.url },
};

/** Drives both the jump-to nav and the render loop — same ordering, same
 *  filtering — so unlinked sections vanish from both surfaces simultaneously.
 *
 *  Filtering by linkedness (presence of the platform ID on the magnet
 *  client row) only kicks in on the single-client view, where `links` is
 *  populated. On the all-clients view, `links` is undefined and every
 *  platform always renders — a quiet window for one platform isn't a
 *  signal to hide it across the whole portfolio. */
function buildVisibleIds(
  hasLocalPresence: boolean,
  links: PlatformLinks | undefined
): string[] {
  // No `links` → all-clients view → show everything.
  const isLinked = (key: keyof PlatformLinks): boolean =>
    links ? links[key] : true;

  const ids: string[] = [];
  if (isLinked("fb")) ids.push("fb-ads");
  if (isLinked("googleAds")) ids.push("google-ads");
  if (isLinked("lsa")) ids.push("lsa");
  if (isLinked("gsc")) ids.push("gsc");
  // Bing is keyed off the client's website like GSC — same link flag.
  if (isLinked("gsc")) ids.push("bing");
  if (isLinked("ga")) ids.push("ga");
  // LLM traffic is a GA-derived sub-report — gate on the same flag.
  if (isLinked("ga")) ids.push("llm");
  if (hasLocalPresence) ids.push("local");
  if (isLinked("ghl")) ids.push("ghl-forms");
  if (isLinked("ghl")) ids.push("ghl-calls");
  return ids;
}

/** Returns the id of the section currently closest to the top of the viewport. */
function useActiveSection(ids: readonly string[]): string | null {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        // Pick the entry closest to the top of the viewport whose top has
        // already crossed the trigger line (e.g. 30% from top). Fall back to
        // the first entry above the viewport if none is currently inside it.
        const inView = entries.filter((e) => e.isIntersecting);
        if (inView.length > 0) {
          const top = inView.reduce((best, cur) =>
            cur.boundingClientRect.top < best.boundingClientRect.top ? best : cur
          );
          setActive(top.target.id);
        }
      },
      // Top trigger line ~25% down from the top of the viewport.
      { rootMargin: "-25% 0px -65% 0px", threshold: 0 }
    );

    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [ids]);

  return active;
}

export function DetailedSectionNav({
  idPrefix = "",
  visibleIds,
}: {
  idPrefix?: string;
  /** Pre-filtered list of section ids in display order. Empty sections are
   *  already stripped upstream by `buildVisibleIds`. */
  visibleIds: string[];
}) {
  const ids = visibleIds.map((id) => `${idPrefix}${id}`);
  const active = useActiveSection(ids);

  if (visibleIds.length === 0) return null;

  return (
    <div className="sticky top-2 z-30 -mx-1">
      <div
        className={cn(
          "rounded-2xl border border-border bg-card/95 backdrop-blur-md",
          "shadow-[0_2px_8px_-2px_oklch(0_0_0_/_0.08),0_8px_24px_-12px_oklch(0_0_0_/_0.12)]",
          "dark:shadow-[0_4px_16px_-4px_oklch(0_0_0_/_0.4)]",
          "px-3 py-2"
        )}
      >
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.16em] text-primary pr-2 shrink-0 border-r border-border/60">
            <Navigation className="h-3 w-3" />
            Jump to
          </span>
          {visibleIds.map((id) => {
            const item = NAV_BY_ID[id];
            if (!item) return null;
            const fullId = `${idPrefix}${id}`;
            const isActive = active === fullId;
            return (
              <a
                key={id}
                href={`#${fullId}`}
                className={cn(
                  "group inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap",
                  "ring-1 ring-inset transition-all duration-150",
                  isActive
                    ? "bg-primary/12 text-primary ring-primary/40 shadow-sm"
                    : "bg-muted/40 text-foreground/85 ring-border/60 hover:bg-card hover:text-foreground hover:ring-primary/40 hover:shadow-md hover:-translate-y-[1px]"
                )}
              >
                {item.iconUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.iconUrl}
                    alt=""
                    className="h-4 w-4 shrink-0 object-contain"
                    loading="lazy"
                  />
                ) : item.Icon ? (
                  <item.Icon
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      isActive ? "text-primary" : "text-foreground/70"
                    )}
                  />
                ) : null}
                {item.label}
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function DetailedAnalyticsSections({
  detailed,
  idPrefix = "",
  localPresence = null,
}: {
  detailed: DetailedAnalytics;
  windowLabel: string;
  idPrefix?: string;
  /** Per-client embed links. Pass `null` (default) on cross-client views to
   *  hide the Local Presence section entirely. */
  localPresence?: LocalPresence | null;
}) {
  const hasLocalPresence =
    !!localPresence &&
    (localPresence.geogridLinks.length > 0 || !!localPresence.adviceLocalLink);

  const visibleIds = buildVisibleIds(hasLocalPresence, localPresence?.links);
  const showId = (id: string) => visibleIds.includes(id);

  return (
    <div className="space-y-5">
      <DetailedSectionNav idPrefix={idPrefix} visibleIds={visibleIds} />

      {showId("fb-ads") && (
        <div id={`${idPrefix}fb-ads`}>
          <FacebookAdsSection data={detailed.fbAds} />
        </div>
      )}

      {showId("google-ads") && (
        <div id={`${idPrefix}google-ads`}>
          <GoogleAdsSection data={detailed.googleAds} />
        </div>
      )}

      {showId("lsa") && (
        <div id={`${idPrefix}lsa`}>
          <LsaSection data={detailed.lsa} />
        </div>
      )}

      {showId("gsc") && (
        <div id={`${idPrefix}gsc`}>
          <GscSection data={detailed.gsc} />
        </div>
      )}

      {showId("bing") && (
        <div id={`${idPrefix}bing`}>
          <BingSearchConsoleSection data={detailed.bing} />
        </div>
      )}

      {showId("ga") && (
        <div id={`${idPrefix}ga`}>
          <GaSection data={detailed.ga} />
        </div>
      )}

      {showId("llm") && (
        <div id={`${idPrefix}llm`}>
          <LlmTrafficSection data={detailed.llm} />
        </div>
      )}

      {hasLocalPresence && (
        <div id={`${idPrefix}local`}>
          <LocalPresenceSection
            geogridLinks={localPresence!.geogridLinks}
            adviceLocalLink={localPresence!.adviceLocalLink}
          />
        </div>
      )}

      {showId("ghl-forms") && (
        <div id={`${idPrefix}ghl-forms`}>
          <GhlFormsSection data={detailed.ghlForms} />
        </div>
      )}

      {showId("ghl-calls") && (
        <div id={`${idPrefix}ghl-calls`}>
          <GhlCallsSection data={detailed.ghlCalls} />
        </div>
      )}

      {visibleIds.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border/70 p-6 text-center text-[12.5px] text-muted-foreground">
          No platforms linked for this client. Open the client&rsquo;s settings
          under Analytics &rarr; Clients to add platform IDs.
        </div>
      )}
    </div>
  );
}
