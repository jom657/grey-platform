"use client";

import { useEffect, useRef } from "react";

/**
 * Hero atmosphere — dot grid, edge glows, breathing halo, and a
 * mouse-tracking spotlight cursor on desktop only. Pure decoration,
 * `pointer-events-none`. Touch devices skip the cursor effect.
 */
export function HeroBackdrop() {
  const spotlightRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Skip on touch / coarse-pointer devices
    if (window.matchMedia("(hover: none)").matches) return;

    const el = spotlightRef.current;
    if (!el) return;

    let frame = 0;
    let targetX = 50;
    let targetY = 50;
    let curX = 50;
    let curY = 50;

    const onMove = (e: MouseEvent) => {
      const rect = el.getBoundingClientRect();
      targetX = ((e.clientX - rect.left) / rect.width) * 100;
      targetY = ((e.clientY - rect.top) / rect.height) * 100;
      if (!frame) tick();
    };

    const tick = () => {
      curX += (targetX - curX) * 0.12;
      curY += (targetY - curY) * 0.12;
      el.style.setProperty("--mx", `${curX}%`);
      el.style.setProperty("--my", `${curY}%`);
      if (Math.abs(targetX - curX) > 0.1 || Math.abs(targetY - curY) > 0.1) {
        frame = requestAnimationFrame(tick);
      } else {
        frame = 0;
      }
    };

    window.addEventListener("mousemove", onMove);
    return () => {
      window.removeEventListener("mousemove", onMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <>
      {/* Dot grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.18]"
        style={{
          backgroundImage:
            "radial-gradient(oklch(from var(--foreground) l c h / 0.30) 1px, transparent 1px)",
          backgroundSize: "30px 30px",
          maskImage:
            "radial-gradient(ellipse 75% 65% at 50% 40%, #000 35%, transparent 80%)",
        }}
      />

      {/* Breathing primary halo (left) */}
      <div
        className="breath-glow pointer-events-none absolute -left-32 top-40 h-[480px] w-[480px] rounded-full blur-3xl"
        style={{
          background:
            "radial-gradient(circle, oklch(0.74 0.16 240 / 0.18) 0%, transparent 70%)",
        }}
      />
      {/* Breathing accent halo (right) */}
      <div
        className="breath-glow pointer-events-none absolute -right-32 top-60 h-[520px] w-[520px] rounded-full blur-3xl"
        style={{
          background:
            "radial-gradient(circle, oklch(0.82 0.15 200 / 0.14) 0%, transparent 70%)",
          animationDelay: "2.5s",
        }}
      />

      {/* Mouse-tracking spotlight (desktop) */}
      <div
        ref={spotlightRef}
        className="spotlight-cursor pointer-events-none absolute inset-0 hidden md:block"
        aria-hidden
      />
    </>
  );
}
