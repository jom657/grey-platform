import Image from "next/image";
import { cn } from "@/lib/utils";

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
   *  size still follows `size`. Lets the sidebar enlarge just the mark
   *  without bumping every other place that uses `size="sm"`. */
  markPx?: number;
  /** Optional small subtitle line rendered beneath the wordmark (e.g.
   *  "PLATFORM"). Stacks tight against the wordmark so the text block
   *  reads as one balanced unit beside the mark. */
  tagline?: string;
}

export function BrandLogo({ variant = "full", size = "md", className, onDark, markPx, tagline }: BrandLogoProps) {
  const logoSize = { sm: 36, md: 52, lg: 72 };
  const px = markPx ?? logoSize[size];
  const fontSize = size === "sm" ? "1rem" : size === "lg" ? "1.7rem" : "1.25rem";

  // Mode: 'auto' renders both wordmark variants and hides the wrong one with
  // dark: class variants — guarantees SSR/CSR DOM parity. 'dark' / 'light'
  // force one branch (used in static surfaces like landing/auth where the
  // background is intentionally fixed regardless of theme).
  const mode: "auto" | "dark" | "light" =
    onDark === undefined ? "auto" : onDark ? "dark" : "light";

  const imgClass =
    mode === "dark"
      ? "[mix-blend-mode:screen]"
      : mode === "light"
        ? "[mix-blend-mode:multiply] brightness-[0.7] contrast-[1.15]"
        : "[mix-blend-mode:multiply] brightness-[0.7] contrast-[1.15] dark:[mix-blend-mode:screen] dark:brightness-100 dark:contrast-100";

  const showDarkText = mode === "dark" || mode === "auto";
  const showLightText = mode === "light" || mode === "auto";
  const darkTextClass = mode === "dark" ? "inline-flex" : "hidden dark:inline-flex";
  const lightTextClass = mode === "light" ? "inline-block" : "inline-block dark:hidden";

  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <div
        className="brand-mark"
        style={{ position: "relative", width: px, height: px, flexShrink: 0 }}
      >
        <Image
          src="/logo_final.png"
          alt="Magnet Marketing"
          fill
          sizes={`${px * 2}px`}
          className={cn("object-contain", imgClass)}
          priority
        />
      </div>

      {variant === "full" && (
        <div className="flex flex-col leading-none gap-[3px]">
          {showDarkText && (
            // No whitespace between child spans — prevents the inline spacing gap between "t" and "O"
            <span
              className={darkTextClass}
              style={{
                fontFamily: "var(--font-brand, sans-serif)",
                fontWeight: 700,
                letterSpacing: "0.03em",
                fontSize,
                // 1.15 (instead of 1) makes the line box tall enough to
                // contain the "g" descender, so it can't overlap the
                // PLATFORM tagline below.
                lineHeight: 1.15,
                alignItems: "baseline",
                gap: 0,
              }}
            ><span style={{
                // Logo recipe: mid-cobalt fill (navy "block weight") with a
                // layered electric-cyan glow via text-shadow ("edge highlight").
                // Solid fill (not background-clip:text) so the font keeps
                // subpixel antialiasing and reads rounded/crisp.
                color: "#6aa3df",
                textShadow:
                  "0 0 3px rgba(34, 211, 238, 0.75), 0 0 10px rgba(34, 211, 238, 0.5), 0 0 22px rgba(60, 200, 240, 0.3)",
                letterSpacing: "0.03em",
              }}>Magnet</span><span style={{
                color: "#d6f0ff",
                textShadow: "0 0 4px rgba(100, 210, 255, 0.9), 0 0 10px rgba(60, 180, 255, 0.4)",
                letterSpacing: "0.03em",
              }}>OS</span></span>
          )}

          {showLightText && (
            <span
              className={cn(
                "leading-none",
                size === "sm" ? "text-sm" : size === "lg" ? "text-2xl" : "text-lg",
                lightTextClass
              )}
              style={{
                fontFamily: "var(--font-brand, sans-serif)",
                fontWeight: 700,
                letterSpacing: "0.03em",
              }}
            >
              MagnetOS
            </span>
          )}

          {tagline && (
            <span
              className={cn(
                "uppercase font-semibold tracking-[0.2em] leading-none",
                size === "sm" ? "text-[9px]" : size === "lg" ? "text-[12px]" : "text-[10.5px]",
                "text-foreground/55 dark:text-foreground/45"
              )}
              style={{ fontFamily: "var(--font-brand, sans-serif)" }}
            >
              {tagline}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
