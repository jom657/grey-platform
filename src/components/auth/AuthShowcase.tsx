"use client";

import { useState, useSyncExternalStore, type CSSProperties } from "react";
import { ArrowDown, ArrowUp, Check, Minus, Pause, Play } from "lucide-react";
import { AUTH_GRID, rankBand } from "./auth-grid-data";

// The rotating panel of the team sign-in: four views of what an agency's
// client report shows. Sample data, decorative visuals (aria-hidden); the
// headline and description of each slide are the readable content.
// Styles in src/app/(auth)/auth.css. The progress bar's own CSS animation is
// the timer: when it ends, the next slide shows. Hover, keyboard focus and
// the pause button pause it; with reduced motion it starts paused.

const SLIDES = [
  {
    key: "grid",
    title: "Watch every client climb the map.",
    body: "Map rank grids show where a client ranks across their service area. Green means top 3.",
  },
  {
    key: "rankings",
    title: "Rankings that prove the work.",
    body: "Keyword positions from Search Console and rank tracking, month after month.",
  },
  {
    key: "leads",
    title: "Calls and leads, not just clicks.",
    body: "Profile calls, form leads and cost per lead from GA4, Ads, CallRail and HighLevel.",
  },
  {
    key: "ai",
    title: "Seen in AI answers, too.",
    body: "Check whether ChatGPT, Google AI Overviews, Perplexity and Gemini name each client.",
  },
] as const;

const BAND = ["", "var(--as-g1)", "var(--as-g2)", "var(--as-g3)", "var(--as-g4)", "var(--as-g5)"];
const RANK_BARS = [18, 24, 33, 38, 46, 52, 58, 63, 70, 74, 82, 90];
const KEYWORDS = [
  { query: "emergency plumber", position: "1.8", change: "4" },
  { query: "water heater repair", position: "3.4", change: "6" },
  { query: "plumber near me", position: "2.1", change: "9" },
];
const LEADS = [
  { label: "Profile calls", value: "296", delta: "31%" },
  { label: "Form leads", value: "64", delta: "12%" },
  { label: "Directions", value: "152", delta: "9%" },
  { label: "Cost per lead", value: "$38", delta: "14%", down: true },
];
const AI = [
  { name: "ChatGPT", named: true },
  { name: "Google AI Overviews", named: true },
  { name: "Perplexity", named: true },
  { name: "Gemini", named: false },
];

function rankLabel(rank: number) {
  return rank >= 20 ? "20+" : String(rank);
}

function MapGrid() {
  return (
    <div className="auth-field">
      {AUTH_GRID.map((dot, i) => (
        <span
          key={i}
          className="auth-dot"
          style={
            {
              "--from": BAND[rankBand(dot.before)],
              "--to": BAND[rankBand(dot.after)],
              "--d": dot.distance.toFixed(2),
            } as CSSProperties
          }
        >
          {dot.isCenter ? (
            <span className="auth-pin" />
          ) : (
            <>
              <span className="auth-old">{rankLabel(dot.before)}</span>
              <span className="auth-new">{rankLabel(dot.after)}</span>
            </>
          )}
        </span>
      ))}
    </div>
  );
}

function RankingsCard() {
  return (
    <div className="auth-paper">
      <p className="auth-paper-title">Keyword rankings</p>
      <p className="auth-paper-sub">Keywords in the top 3, last 12 months</p>
      <div className="auth-bars">
        {RANK_BARS.map((h, i) => (
          <span key={i} style={{ "--h": h / 100, "--i": i } as CSSProperties} />
        ))}
      </div>
      <ul className="auth-rows">
        {KEYWORDS.map((k) => (
          <li key={k.query}>
            <span>{k.query}</span>
            <span className="auth-num">{k.position}</span>
            <span className="auth-up">
              <ArrowUp className="h-3 w-3" strokeWidth={3} />
              {k.change}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LeadsCard() {
  return (
    <div className="auth-paper">
      <p className="auth-paper-title">Calls and leads</p>
      <p className="auth-paper-sub">Last 30 days, against the 30 before</p>
      <div className="auth-tiles">
        {LEADS.map((l, i) => (
          <div key={l.label} className="auth-tile" style={{ "--i": i } as CSSProperties}>
            <span className="auth-paper-sub">{l.label}</span>
            <span className="auth-tile-value">{l.value}</span>
            <span className="auth-up">
              {l.down ? <ArrowDown className="h-3 w-3" strokeWidth={3} /> : <ArrowUp className="h-3 w-3" strokeWidth={3} />}
              {l.delta}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function AiCard() {
  return (
    <div className="auth-paper">
      <p className="auth-paper-title">AI search visibility</p>
      <p className="auth-paper-sub">Asked: &ldquo;best emergency plumber near me&rdquo;</p>
      <ul className="auth-ai">
        {AI.map((a, i) => (
          <li key={a.name} style={{ "--i": i } as CSSProperties}>
            <span>{a.name}</span>
            {a.named ? (
              <span className="auth-ai-yes">
                <Check className="h-3.5 w-3.5" strokeWidth={3} />
                Named
              </span>
            ) : (
              <span className="auth-ai-no">
                <Minus className="h-3.5 w-3.5" strokeWidth={3} />
                Not yet
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="auth-ai-sum">
        <span className="auth-tile-value">3 of 4</span> AI assistants name this client
      </p>
    </div>
  );
}

const REDUCED = "(prefers-reduced-motion: reduce)";
function subscribeReducedMotion(onChange: () => void) {
  const mq = window.matchMedia(REDUCED);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
function readReducedMotion() {
  return window.matchMedia(REDUCED).matches;
}

const VISUALS = { grid: MapGrid, rankings: RankingsCard, leads: LeadsCard, ai: AiCard };

export function AuthShowcase() {
  const [active, setActive] = useState(0);
  // Bumped on every slide change so the incoming visual remounts and its
  // entrance (the grid's wave, the bars' rise) plays again.
  const [visit, setVisit] = useState(0);
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
  const [userPaused, setUserPaused] = useState<boolean | null>(null);
  const paused = userPaused ?? reducedMotion;

  function show(i: number) {
    setActive(i);
    setVisit((v) => v + 1);
  }

  return (
    <div
      className="auth-show"
      role="region"
      aria-roledescription="carousel"
      aria-label="What your clients' reports show"
      data-paused={paused || undefined}
    >
      <div aria-hidden className="auth-visuals">
        {SLIDES.map((s, i) => {
          const Visual = VISUALS[s.key];
          return (
            <div key={s.key} className={`auth-visual auth-visual-${s.key}`} data-active={i === active || undefined}>
              <Visual key={i === active ? visit : "idle"} />
            </div>
          );
        })}
      </div>

      <div className="auth-floor relative z-10 mt-auto hidden px-14 pb-12 pt-24 lg:block xl:px-16 xl:pb-14">
        <div className="auth-copy" aria-live={paused ? "polite" : "off"}>
          {SLIDES.map((s, i) => (
            <div
              key={s.key}
              className="auth-copy-item"
              data-active={i === active || undefined}
              aria-hidden={i !== active}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${SLIDES.length}`}
            >
              <h2 className="auth-title">{s.title}</h2>
              <p className="auth-lede">{s.body}</p>
            </div>
          ))}
        </div>

        <div className="auth-controls">
          <div className="auth-steps">
            {SLIDES.map((s, i) => (
              <button
                key={s.key}
                type="button"
                className="auth-step"
                data-active={i === active || undefined}
                data-done={i < active || undefined}
                aria-label={`Show slide ${i + 1} of ${SLIDES.length}`}
                aria-current={i === active ? "true" : undefined}
                onClick={() => show(i)}
              >
                <span
                  key={i === active ? visit : "idle"}
                  className="auth-step-fill"
                  onAnimationEnd={() => show((active + 1) % SLIDES.length)}
                />
              </button>
            ))}
          </div>
          <button
            type="button"
            className="auth-pause"
            onClick={() => setUserPaused(!paused)}
            aria-label={paused ? "Play slides" : "Pause slides"}
          >
            {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
