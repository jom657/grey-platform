"use client";

import { useEffect, useRef, useState } from "react";

interface StatCounterProps {
  value: number;
  /** Render the value with this prefix/suffix (e.g. "×", "%", "+"). */
  prefix?: string;
  suffix?: string;
  /** ms */
  duration?: number;
  /** Render hook for special "0" stat */
  forceZero?: boolean;
  className?: string;
}

/**
 * Counts from 0 to `value` with eased timing the moment the element
 * scrolls into view. Triggers exactly once.
 */
export function StatCounter({
  value,
  prefix = "",
  suffix = "",
  duration = 1500,
  forceZero = false,
  className = "",
}: StatCounterProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [display, setDisplay] = useState(forceZero ? value : 0);
  const triggered = useRef(false);

  useEffect(() => {
    if (forceZero) return;
    const el = ref.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && !triggered.current) {
            triggered.current = true;
            const start = performance.now();
            const tick = (now: number) => {
              const t = Math.min(1, (now - start) / duration);
              // easeOutCubic
              const eased = 1 - Math.pow(1 - t, 3);
              setDisplay(Math.round(value * eased));
              if (t < 1) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.5 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [value, duration, forceZero]);

  return (
    <span ref={ref} className={className}>
      {prefix}
      {display}
      {suffix}
    </span>
  );
}
