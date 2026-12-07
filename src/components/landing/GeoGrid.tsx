"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { AVERAGE_AFTER, AVERAGE_BEFORE, DOTS, colorFor } from "./geo-grid-data";

// Landing hero: a 9×9 map-rank grid with a Before / After switch. It flips to
// "after" by itself the first time it is on screen; after that the visitor
// drives it. All motion is CSS transitions keyed off data-state (see
// .lp-grid-card in src/app/landing.css), so a toggle mid-flip retargets
// smoothly instead of restarting. Sample data: ./geo-grid-data.ts.

export function GeoGrid() {
  const ref = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const [after, setAfter] = useState(false);

  // First time the card is on screen, show the result once by itself.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        timer = setTimeout(() => {
          if (!touched.current) setAfter(true);
        }, 650);
      },
      { threshold: 0.5 }
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, []);

  const choose = (next: boolean) => {
    touched.current = true;
    setAfter(next);
  };

  const shown = after ? AVERAGE_AFTER : AVERAGE_BEFORE;

  return (
    <div ref={ref} className="lp-paper lp-grid-card" data-state={after ? "after" : "before"}>
      <div className="lp-paper-head lp-grid-head">
        <div>
          <div className="lp-paper-title">Map rank grid</div>
          <div className="lp-paper-sub">&ldquo;emergency plumber&rdquo;, 5 mile grid</div>
        </div>
        <div className="lp-seg" role="group" aria-label="Show rankings">
          <button type="button" aria-pressed={!after} onClick={() => choose(false)}>
            Before
          </button>
          <button type="button" aria-pressed={after} onClick={() => choose(true)}>
            After
          </button>
          {/* Same labels, white-on-ink, clipped to the active half. Sliding the
              clip changes the colour exactly at the edge. */}
          <div className="lp-seg-active" aria-hidden="true">
            <span>Before</span>
            <span>After</span>
          </div>
        </div>
      </div>

      <div className="lp-geo" role="img" aria-label={`Sample map rank grid, average rank ${shown.toFixed(1)}`}>
        {DOTS.map((dot, i) => (
          <span
            key={i}
            className="lp-dot"
            aria-hidden="true"
            style={
              {
                "--from": colorFor(dot.before),
                "--to": colorFor(dot.after),
                "--d": dot.distance.toFixed(2),
              } as CSSProperties
            }
          >
            <span className="lp-swap-old">{dot.before >= 20 ? "20+" : dot.before}</span>
            <span className="lp-swap-new">{dot.after}</span>
          </span>
        ))}
        <span className="lp-pin" aria-hidden="true" />
      </div>

      <div className="lp-geo-foot">
        <div className="lp-scale" aria-hidden="true">
          <i style={{ background: "var(--lp-g1)" }} />
          1–3
          <i style={{ background: "var(--lp-g3)" }} />
          7–10
          <i style={{ background: "var(--lp-g5)" }} />
          16+
        </div>
        <div className="lp-avg">
          <b className="lp-avg-num">
            <span className="lp-swap-old">{AVERAGE_BEFORE.toFixed(1)}</span>
            <span className="lp-swap-new">{AVERAGE_AFTER.toFixed(1)}</span>
          </b>
          avg rank<span className="lp-swap-new">, was {AVERAGE_BEFORE.toFixed(1)}</span>
        </div>
      </div>

      {/* Without JS nothing flips the grid: show the result. */}
      <noscript>
        <style>{`.lp-grid-card .lp-dot::before { opacity: 1 !important; transform: none !important; } .lp-grid-card .lp-swap-new { opacity: 1 !important; filter: none !important; } .lp-grid-card .lp-swap-old { opacity: 0 !important; } .lp-seg { display: none !important; }`}</style>
      </noscript>
    </div>
  );
}
