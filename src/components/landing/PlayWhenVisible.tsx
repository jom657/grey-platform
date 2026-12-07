"use client";

import { useEffect, useRef, type ReactNode } from "react";

// Marks its box with data-play once it is on screen, so a chart that draws
// itself (bars, donut: see [data-play] in src/app/landing.css) does it when
// the visitor can actually see it, not off screen.
export function PlayWhenVisible({
  className,
  threshold = 0.35,
  children,
}: {
  className?: string;
  threshold?: number;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Set directly on the element: no re-render needed for a one-way switch.
    const play = () => el.setAttribute("data-play", "");
    if (typeof IntersectionObserver === "undefined") {
      play();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          play();
          observer.disconnect();
        }
      },
      { threshold }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [threshold]);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
