"use client";

import { cn } from "@/lib/utils";
import { usePlatformBrand } from "@/components/shared/brand-context";

interface BrandLogoProps {
  variant?: "full" | "compact";
  size?: "sm" | "md" | "lg";
  className?: string;
  /**
   * - `undefined` (default): auto-adapt via the `.dark` class on `<html>`.
   *   Renders identical DOM on server + client; theme drives visibility via CSS.
   * - `true`: force the dark-surface treatment (e.g. landing hero on dark gradient).
   * - `false`: force the light-surface treatment.
   */
  onDark?: boolean;
  /** Optional override for the mark (logo plate) pixel dimension. Wordmark
   *  size still follows `size`. */
  markPx?: number;
  /** Optional small subtitle line rendered beneath the wordmark (e.g. "PLATFORM"). */
  tagline?: string;
}

/**
 * The platform's brand (PLATFORM_NAME / PLATFORM_LOGO_*_URL via BrandProvider).
 * With no logo URL configured, platform pages show the built-in logo (`brand.lockup`); other
 * brands get a neutral lettermark of the name.
 */
export function BrandLogo({ variant = "full", size = "md", className, onDark, markPx, tagline }: BrandLogoProps) {
  const brand = usePlatformBrand();
  const logoSize = { sm: 36, md: 52, lg: 72 };
  const px = markPx ?? logoSize[size];
  const fontSize = size === "sm" ? "1rem" : size === "lg" ? "1.7rem" : "1.25rem";

  const mode: "auto" | "dark" | "light" = onDark === undefined ? "auto" : onDark ? "dark" : "light";
  const showDark = mode === "dark" || mode === "auto";
  const showLight = mode === "light" || mode === "auto";
  const darkOnly = mode === "dark" ? "" : "hidden dark:block";
  const lightOnly = mode === "light" ? "" : "block dark:hidden";
  const darkTextClass = mode === "dark" ? "inline-flex" : "hidden dark:inline-flex";
  const lightTextClass = mode === "light" ? "inline-block" : "inline-block dark:hidden";

  const lightLogo = brand.logoLightUrl ?? brand.logoDarkUrl;
  const darkLogo = brand.logoDarkUrl ?? brand.logoLightUrl;
  const initial = brand.name.trim().charAt(0).toUpperCase() || "•";

  const taglineEl = tagline && (
    <span
      className={cn(
        "uppercase font-semibold tracking-[0.2em] leading-none",
        size === "sm" ? "text-[9px]" : size === "lg" ? "text-[12px]" : "text-[10.5px]",
        "text-foreground/55 dark:text-foreground/45"
      )}
      style={{ fontFamily: "var(--font-outfit, sans-serif)" }}
    >
      {tagline}
    </span>
  );

  if (brand.lockup) {
    const { light, dark, mark } = brand.lockup;
    if (variant === "compact") {
      // eslint-disable-next-line @next/next/no-img-element -- small static SVG
      return <img src={mark} alt={brand.name} width={px} height={px} className={cn("shrink-0", className)} />;
    }
    const height = { sm: 26, md: 34, lg: 44 }[size];
    const img = "w-auto max-w-full object-contain object-left";
    return (
      <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- static SVG */}
        {showLight && <img src={light} alt={brand.name} style={{ height }} className={cn(img, lightOnly)} />}
        {/* eslint-disable-next-line @next/next/no-img-element -- static SVG */}
        {showDark && <img src={dark} alt={brand.name} style={{ height }} className={cn(img, darkOnly)} />}
        {taglineEl}
      </div>
    );
  }

  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <div
        className="brand-mark"
        style={{ position: "relative", width: px, height: px, flexShrink: 0 }}
        aria-hidden={variant === "full" ? true : undefined}
      >
        {lightLogo || darkLogo ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- configured external URL */}
            {showLight && lightLogo && <img src={lightLogo} alt={brand.name} className={cn("h-full w-full object-contain", lightOnly)} />}
            {/* eslint-disable-next-line @next/next/no-img-element -- configured external URL */}
            {showDark && darkLogo && <img src={darkLogo} alt={brand.name} className={cn("h-full w-full object-contain", darkOnly)} />}
          </>
        ) : (
          <div
            role="img"
            aria-label={brand.name}
            className="flex h-full w-full items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/25"
            style={{ fontFamily: "var(--font-outfit, sans-serif)", fontWeight: 800, fontSize: Math.round(px * 0.46) }}
          >
            {initial}
          </div>
        )}
      </div>

      {variant === "full" && (
        <div className="flex flex-col leading-none gap-[3px]">
          {showDark && (
            <span
              className={darkTextClass}
              style={{
                fontFamily: "var(--font-outfit, sans-serif)",
                fontWeight: 700,
                letterSpacing: "0.03em",
                fontSize,
                lineHeight: 1.15,
                color: "#d6f0ff",
                textShadow: "0 0 4px rgba(100, 210, 255, 0.6), 0 0 10px rgba(60, 180, 255, 0.3)",
              }}
            >
              {brand.name}
            </span>
          )}

          {showLight && (
            <span
              className={cn(
                "leading-none text-foreground",
                size === "sm" ? "text-sm" : size === "lg" ? "text-2xl" : "text-lg",
                lightTextClass
              )}
              style={{ fontFamily: "var(--font-outfit, sans-serif)", fontWeight: 700, letterSpacing: "0.03em" }}
            >
              {brand.name}
            </span>
          )}

          {taglineEl}
        </div>
      )}
    </div>
  );
}
