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
}

export function BrandLogo({ variant = "full", size = "md", className, onDark, markPx }: BrandLogoProps) {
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
        <>
          {showDarkText && (
            // No whitespace between child spans — prevents the inline spacing gap between "t" and "O"
            <span
              className={darkTextClass}
              style={{
                fontFamily: "var(--font-brand, sans-serif)",
                fontWeight: 700,
                letterSpacing: "0.03em",
                fontSize,
                lineHeight: 1,
                alignItems: "baseline",
                gap: 0,
              }}
            ><span style={{
                color: "rgba(130, 175, 225, 0.95)",
                textShadow: "0 0 5px rgba(80, 150, 255, 0.75), 0 0 16px rgba(60, 130, 240, 0.45)",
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
        </>
      )}
    </div>
  );
}
