"use client";

import { useEffect, useState } from "react";
import {
  ClipboardList,
  Facebook,
  Globe2,
  MapPin,
  MapPinned,
  Megaphone,
  Navigation,
  PhoneCall,
  Search,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { FacebookAdsSection } from "./sections/FacebookAdsSection";
import { GoogleAdsSection } from "./sections/GoogleAdsSection";
import { LsaSection } from "./sections/LsaSection";
import { GhlFormsSection } from "./sections/GhlFormsSection";
import { GhlCallsSection } from "./sections/GhlCallsSection";
import { GscSection } from "./sections/GscSection";
import { GaSection } from "./sections/GaSection";
import { LocalPresenceSection } from "./sections/LocalPresenceSection";
import type { DetailedAnalytics } from "@/lib/magnet/detailed-types";
import type { LocalPresence } from "@/actions/analytics";

type NavItem = {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  iconClass: string;
};

const BASE_NAV_ITEMS: NavItem[] = [
  { id: "fb-ads", label: "Facebook Ads", icon: Facebook, iconClass: "text-sky-500" },
  { id: "google-ads", label: "Google Ads", icon: Megaphone, iconClass: "text-amber-500" },
  { id: "lsa", label: "Local Service", icon: MapPin, iconClass: "text-emerald-500" },
  { id: "gsc", label: "Search Console", icon: Search, iconClass: "text-foreground/80" },
  { id: "ga", label: "Analytics (GA)", icon: Globe2, iconClass: "text-primary" },
  { id: "ghl-forms", label: "Forms", icon: ClipboardList, iconClass: "text-primary" },
  { id: "ghl-calls", label: "Calls", icon: PhoneCall, iconClass: "text-rose-500" },
];

const LOCAL_NAV_ITEM: NavItem = {
  id: "local",
  label: "Local Presence",
  icon: MapPinned,
  iconClass: "text-emerald-500",
};

/** Inserts the "Local Presence" entry right before Forms (GHL data) when the
 *  client has anything to render. Done at runtime so the all-clients view
 *  doesn't get a dead nav link. */
function buildNavItems(hasLocalPresence: boolean): NavItem[] {
  if (!hasLocalPresence) return BASE_NAV_ITEMS;
  const idx = BASE_NAV_ITEMS.findIndex((i) => i.id === "ghl-forms");
  return [
    ...BASE_NAV_ITEMS.slice(0, idx),
    LOCAL_NAV_ITEM,
    ...BASE_NAV_ITEMS.slice(idx),
  ];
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
  hasLocalPresence = false,
}: {
  idPrefix?: string;
  hasLocalPresence?: boolean;
}) {
  const navItems = buildNavItems(hasLocalPresence);
  const ids = navItems.map((i) => `${idPrefix}${i.id}`);
  const active = useActiveSection(ids);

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
          {navItems.map((item) => {
            const fullId = `${idPrefix}${item.id}`;
            const isActive = active === fullId;
            return (
              <a
                key={item.id}
                href={`#${fullId}`}
                className={cn(
                  "group inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap",
                  "ring-1 ring-inset transition-all duration-150",
                  isActive
                    ? "bg-primary/12 text-primary ring-primary/40 shadow-sm"
                    : "bg-muted/40 text-foreground/85 ring-border/60 hover:bg-card hover:text-foreground hover:ring-primary/40 hover:shadow-md hover:-translate-y-[1px]"
                )}
              >
                <item.icon
                  className={cn(
                    "h-3.5 w-3.5 shrink-0",
                    isActive ? "text-primary" : item.iconClass
                  )}
                />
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

  return (
    <div className="space-y-5">
      <DetailedSectionNav
        idPrefix={idPrefix}
        hasLocalPresence={hasLocalPresence}
      />

      <div id={`${idPrefix}fb-ads`}>
        <FacebookAdsSection data={detailed.fbAds} />
      </div>

      <div id={`${idPrefix}google-ads`}>
        <GoogleAdsSection data={detailed.googleAds} />
      </div>

      <div id={`${idPrefix}lsa`}>
        <LsaSection data={detailed.lsa} />
      </div>

      <div id={`${idPrefix}gsc`}>
        <GscSection data={detailed.gsc} />
      </div>

      <div id={`${idPrefix}ga`}>
        <GaSection data={detailed.ga} />
      </div>

      {hasLocalPresence && (
        <div id={`${idPrefix}local`}>
          <LocalPresenceSection
            geogridLinks={localPresence!.geogridLinks}
            adviceLocalLink={localPresence!.adviceLocalLink}
          />
        </div>
      )}

      <div id={`${idPrefix}ghl-forms`}>
        <GhlFormsSection data={detailed.ghlForms} />
      </div>

      <div id={`${idPrefix}ghl-calls`}>
        <GhlCallsSection data={detailed.ghlCalls} />
      </div>
    </div>
  );
}
