"use client";

// Source switcher: rounded tabs with a line icon and the full source name. The active tab sits
// on the sunk fill with a red icon. With `links` (one client), an unconnected source is left out
// of the row (Jom, 2026-12-07: "don't show the tab if it's not set up").
//
// Responsive: the row scrolls horizontally on narrow screens, chevrons show when tabs are off
// an edge, and the active tab is scrolled into view when it changes.

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { SOURCES, type SourceId } from "./source-registry";
import type { PlatformLinks } from "@/lib/analytics/types";

/** Map from SourceId to key on PlatformLinks. AI search traffic is read from Google Analytics.
 *  Sources not in this map have no connection signal here (the page hides them by its own rules). */
const LINKED_KEY_BY_ID: Partial<Record<SourceId, keyof PlatformLinks>> = {
  fb: "fb",
  google: "googleAds",
  lsa: "lsa",
  gsc: "gsc",
  ga: "ga",
  gbp: "gbp",
  ghl: "ghl",
  llm: "ga",
};

/** "off" when one client is in view and the source isn't connected for it. */
export function tabState(id: SourceId, links: PlatformLinks | null): "on" | "off" {
  if (!links) return "on";
  const key = LINKED_KEY_BY_ID[id];
  return key && !links[key] ? "off" : "on";
}

export function SourceTabsBar({
  active,
  onChange,
  hiddenIds,
  links,
}: {
  active: SourceId;
  onChange: (id: SourceId) => void;
  /** Source ids to leave out of the bar. The active source always renders, so the user is
   *  never stuck on an invisible tab. */
  hiddenIds?: Set<SourceId> | ReadonlySet<SourceId>;
  /** When provided (one client), unconnected sources are left out. The active tab always renders. */
  links?: PlatformLinks | null;
}) {
  const sources = useMemo(
    () =>
      SOURCES.filter(
        (s) => s.id === active || (!hiddenIds?.has(s.id) && tabState(s.id, links ?? null) === "on")
      ),
    [hiddenIds, active, links]
  );

  const navRef = useRef<HTMLElement | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  useEffect(() => {
    const nav = navRef.current;
    const btn = activeRef.current;
    if (!nav || !btn) return;
    const navRect = nav.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    if (btnRect.left < navRect.left + 24 || btnRect.right > navRect.right - 24) {
      btn.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  }, [active]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const update = () => {
      setCanLeft(nav.scrollLeft > 4);
      setCanRight(nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4);
    };
    update();
    nav.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      nav.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [sources]);

  const scrollByStep = (dir: 1 | -1) => navRef.current?.scrollBy({ left: dir * 240, behavior: "smooth" });
  const chevron =
    "absolute top-1/2 z-10 hidden -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card p-1 text-muted-foreground shadow-sm hover:text-foreground sm:flex";

  return (
    <div className="relative">
      {canLeft && (
        <button type="button" aria-label="Scroll tabs left" onClick={() => scrollByStep(-1)} className={`${chevron} left-0`}>
          <ChevronLeft className="h-4 w-4" />
        </button>
      )}
      {canRight && (
        <button type="button" aria-label="Scroll tabs right" onClick={() => scrollByStep(1)} className={`${chevron} right-0`}>
          <ChevronRight className="h-4 w-4" />
        </button>
      )}
      <nav ref={navRef} className="src-nav" aria-label="Analytics sources">
        {sources.map((s) => {
          const isActive = s.id === active;
          return (
            <button
              key={s.id}
              ref={isActive ? activeRef : undefined}
              type="button"
              onClick={() => onChange(s.id)}
              className={`src-tab${isActive ? " active" : ""}`}
              aria-current={isActive ? "page" : undefined}
            >
              <s.Icon aria-hidden="true" />
              <span>{s.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
