"use client";

// Source switcher rendered as a flat navbar (Stripe / Linear style).
// No card chrome — a single hairline border under the row of tabs. Active
// tab gets a glowing 2px underline in the source's identity color + bold
// text. Hover only changes text color. Persists under the Hero on every
// analytics view.
//
// Responsive: on screens too narrow to fit every tab, the row scrolls
// horizontally (scrollbar hidden). When the active tab changes, it is
// auto-scrolled into view so touchscreen users on small phones aren't
// stranded on an offscreen pill. The "JUMP TO" eyebrow + divider drop
// out below 640px to give labels every available pixel.

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Zap, ChevronLeft, ChevronRight } from "lucide-react";
import { SOURCES, type SourceId } from "./source-registry";
import type { PlatformLinks } from "@/actions/analytics";

/** Map from SourceId → key on PlatformLinks. Sources not in this map have
 *  no per-client connection signal (Bing, LLM, Local Presence) and are
 *  always visible regardless of `links`. */
const LINKED_KEY_BY_ID: Partial<Record<SourceId, keyof PlatformLinks>> = {
  fb: "fb",
  google: "googleAds",
  lsa: "lsa",
  gsc: "gsc",
  ga: "ga",
  gbp: "gbp",
  ghl: "ghl",
};

export function SourceTabsBar({
  active,
  onChange,
  hiddenIds,
  links,
}: {
  active: SourceId;
  onChange: (id: SourceId) => void;
  /** Optional set of source ids to hide from the bar. The dispatchers
   *  use this to drop the Local Presence tab when no client is selected
   *  (its data is per-client only). The active source itself is never
   *  hidden — even if it lands in `hiddenIds` it still renders, otherwise
   *  the user gets stuck on an invisible tab. */
  hiddenIds?: Set<SourceId>;
  /** When provided (single-client mode), tabs for unconnected platforms
   *  are hidden — keeps the bar focused on what's actually wired up for
   *  that client. The active tab itself always renders. */
  links?: PlatformLinks | null;
}) {
  const sources = useMemo(() => {
    return SOURCES.filter((s) => {
      if (hiddenIds?.has(s.id) && s.id !== active) return false;
      if (links != null) {
        const key = LINKED_KEY_BY_ID[s.id];
        if (key && !links[key] && s.id !== active) return false;
      }
      return true;
    });
  }, [hiddenIds, links, active]);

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
    const offLeft = btnRect.left < navRect.left + 24;
    const offRight = btnRect.right > navRect.right - 24;
    if (offLeft || offRight) {
      btn.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  }, [active]);

  // Track overflow so the scroll chevrons only show when tabs are actually
  // hidden off an edge.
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

  const scrollByStep = (dir: 1 | -1) =>
    navRef.current?.scrollBy({ left: dir * 240, behavior: "smooth" });

  return (
    <div className="relative">
      {canLeft && (
        <button
          type="button"
          aria-label="Scroll tabs left"
          onClick={() => scrollByStep(-1)}
          className="absolute left-0 top-1/2 z-10 hidden -translate-y-1/2 items-center justify-center rounded-full border border-border/60 bg-card/90 p-1 text-muted-foreground shadow-sm backdrop-blur hover:text-foreground sm:flex"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      )}
      {canRight && (
        <button
          type="button"
          aria-label="Scroll tabs right"
          onClick={() => scrollByStep(1)}
          className="absolute right-0 top-1/2 z-10 hidden -translate-y-1/2 items-center justify-center rounded-full border border-border/60 bg-card/90 p-1 text-muted-foreground shadow-sm backdrop-blur hover:text-foreground sm:flex"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      )}
      <nav
        ref={navRef}
        className="src-nav"
        aria-label="Analytics source navigation"
      >
      <span className="src-nav-eyebrow">
        <Zap className="h-3 w-3" strokeWidth={2.4} />
        Jump to
      </span>
      <span className="src-nav-divider" aria-hidden="true" />
      <div className="src-nav-tabs">
        {sources.map((s) => {
          const isActive = s.id === active;
          const iconColor = isActive ? s.color : "var(--text-3, hsl(220 10% 35%))";
          const style = { "--tab-accent": s.color } as CSSProperties;
          return (
            <button
              key={s.id}
              ref={isActive ? activeRef : undefined}
              type="button"
              onClick={() => onChange(s.id)}
              className={`src-tab${isActive ? " active" : ""}`}
              style={style}
              title={s.label}
              aria-label={s.label}
              aria-current={isActive ? "page" : undefined}
            >
              <span
                className="inline-flex items-center justify-center"
                style={{ color: iconColor }}
              >
                {s.iconUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={s.iconUrl}
                    alt=""
                    className="h-[17px] w-[17px] shrink-0 object-contain"
                    loading="lazy"
                  />
                ) : s.Icon ? (
                  <s.Icon className="h-[17px] w-[17px]" />
                ) : (
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ background: iconColor }}
                  />
                )}
              </span>
              <span>{s.short ?? s.label}</span>
              {s.badge === "new" && (
                <span
                  className="ml-1 rounded-[4px] px-1 py-px text-[9px] font-bold"
                  style={{
                    background: "var(--primary, #F40300)",
                    color: "#FFFFFF",
                    letterSpacing: "0.05em",
                  }}
                >
                  NEW
                </span>
              )}
              {s.badge === "paused" && (
                <span
                  className="ml-1 h-1.5 w-1.5 rounded-full"
                  style={{ background: "var(--text-4, hsl(220 10% 28%))" }}
                />
              )}
            </button>
          );
        })}
        </div>
      </nav>
    </div>
  );
}
