"use client";

// A formatted figure ("1,234", "$1.25k", "12.5%") that counts up when it mounts on the client
// and tweens from the old figure when it changes (a new period or client). Rules (analytics
// motion, globals.css):
// - Mounted while hydrating a server render: shown as is. The server already painted the
//   figure, so counting from 0 would flash it away.
// - No layout shift: the final figure sits in flow (transparent) and sets the width; the
//   counting figure is laid over it, so neighbours (the change arrow) never move.
// - Frames write textContent directly (no React render per frame).
// - prefers-reduced-motion, or a figure we can't parse ("—", "1:23"), is shown without motion.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

type Parsed = { prefix: string; num: number; suffix: string; decimals: number; grouped: boolean };

// One numeric run: optional prefix without digits, the number, a suffix without digits.
const NUMBER_RE = /^(\D*?)(\d[\d,]*(?:\.\d+)?)(\D*)$/;

export function parseFigure(text: string): Parsed | null {
  const m = NUMBER_RE.exec(text);
  if (!m) return null;
  const [, prefix, raw, suffix] = m;
  const num = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(num)) return null;
  const dot = raw.indexOf(".");
  return { prefix, num, suffix, decimals: dot === -1 ? 0 : raw.length - dot - 1, grouped: raw.includes(",") };
}

export function formatFigure(p: Parsed, n: number): string {
  const body = p.grouped
    ? n.toLocaleString("en-US", { minimumFractionDigits: p.decimals, maximumFractionDigits: p.decimals })
    : n.toFixed(p.decimals);
  return `${p.prefix}${body}${p.suffix}`;
}

/** Same prefix, suffix and precision: a tween between them reads as one figure changing. */
function sameShape(a: Parsed, b: Parsed): boolean {
  return a.prefix === b.prefix && a.suffix === b.suffix && a.decimals === b.decimals;
}

const MOUNT_MS = 600;
const CHANGE_MS = 400;
// Strong ease-out (fast start, long settle), close to --an-ease-out.
const easeOut = (t: number) => 1 - Math.pow(1 - t, 4);

const noopSubscribe = () => () => {};

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

export function AnimatedNumber({ value, className, style }: { value: string; className?: string; style?: React.CSSProperties }) {
  // false while hydrating a server render, true for a mount that happens on the client.
  const clientMount = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const shownRef = useRef<HTMLSpanElement>(null);
  // The text on screen right now (null: nothing counted yet, a fresh client mount).
  const liveRef = useRef<string | null>(clientMount ? null : value);
  // The first render's text, kept: React never rewrites the counting span after that (the
  // effect owns it), so the hydration re-render can't swap the figure back to 0.
  const [first] = useState(() => (clientMount ? startText(value) : value));

  useEffect(() => {
    const el = shownRef.current;
    if (!el) return;
    const write = (text: string) => {
      el.textContent = text;
      liveRef.current = text;
    };
    const to = parseFigure(value);
    const prev = liveRef.current;

    let start: number | null = null;
    let duration = 0;
    if (to && !prefersReducedMotion()) {
      if (prev == null) {
        start = 0;
        duration = MOUNT_MS;
      } else if (prev !== value) {
        const from = parseFigure(prev);
        if (from && sameShape(from, to)) {
          start = from.num;
          duration = CHANGE_MS;
        }
      }
    }
    if (!to || start == null) {
      write(value);
      return;
    }

    const begin = performance.now();
    const from = start;
    let frame = 0;
    const tick = (now: number) => {
      // A frame's timestamp can be a little before `begin`: clamp, or the figure dips below the start.
      const t = Math.max(0, Math.min(1, (now - begin) / duration));
      write(t >= 1 ? value : formatFigure(to, from + (to.num - from) * easeOut(t)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    write(formatFigure(to, from));
    frame = requestAnimationFrame(tick);
    // Interrupted (a new figure, or unmount): the next run tweens on from what's on screen.
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return (
    <span className={`relative inline-block whitespace-nowrap tabular-nums${className ? ` ${className}` : ""}`} style={style}>
      {/* The real figure: sets the width, is what screen readers read and what a copy takes. */}
      <span className="opacity-0">{value}</span>
      <span ref={shownRef} aria-hidden className="pointer-events-none absolute left-0 top-0 select-none" suppressHydrationWarning>
        {first}
      </span>
    </span>
  );
}

function startText(value: string): string {
  const p = parseFigure(value);
  return p && !prefersReducedMotion() ? formatFigure(p, 0) : value;
}
