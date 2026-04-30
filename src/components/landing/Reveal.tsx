"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

interface RevealProps {
  children: ReactNode;
  delay?: number; // ms
  className?: string;
  /** When true, reveals immediately (skip IntersectionObserver) */
  immediate?: boolean;
}

/**
 * Wraps children in a fade-up animation that triggers when the element
 * scrolls into view. Use `delay` for staggered reveals across siblings.
 *
 * Class hooks live in globals.css: .reveal-up + .is-revealed
 */
export function Reveal({ children, delay = 0, className = "", immediate = false }: RevealProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState(immediate);

  useEffect(() => {
    if (immediate) return;
    const el = ref.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            window.setTimeout(() => setRevealed(true), delay);
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.15, rootMargin: "0px 0px -8% 0px" }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [delay, immediate]);

  return (
    <div
      ref={ref}
      className={`reveal-up ${revealed ? "is-revealed" : ""} ${className}`}
    >
      {children}
    </div>
  );
}
