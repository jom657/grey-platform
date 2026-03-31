import Image from "next/image";
import { cn } from "@/lib/utils";

interface BrandLogoProps {
  variant?: "full" | "compact";
  size?: "sm" | "md" | "lg";
  className?: string;
  onDark?: boolean;
}

export function BrandLogo({ variant = "full", size = "md", className, onDark = false }: BrandLogoProps) {
  const logoSize = {
    sm: 36,
    md: 52,
    lg: 72,
  };

  const logoTextSize = {
    sm: "text-sm",
    md: "text-lg",
    lg: "text-2xl",
  };

  const px = logoSize[size];
  const fontSize = size === "sm" ? "1rem" : size === "lg" ? "1.7rem" : "1.25rem";

  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <div style={{ position: "relative", width: px, height: px, flexShrink: 0 }}>
        <Image
          src="/logo_final.png"
          alt="Magnet Marketing"
          fill
          sizes={`${px * 2}px`}
          style={{
            objectFit: "contain",
            mixBlendMode: onDark ? "screen" : "normal",
          }}
          priority
        />
      </div>

      {variant === "full" && (
        onDark ? (
          // No whitespace between child spans — prevents the inline spacing gap between "t" and "O"
          <span style={{
            fontFamily: "var(--font-brand, sans-serif)",
            fontWeight: 700,
            letterSpacing: "0.03em",
            fontSize,
            lineHeight: 1,
            display: "inline-flex",
            alignItems: "baseline",
            gap: 0,
          }}><span style={{
              color: "rgba(130, 175, 225, 0.95)",
              textShadow: "0 0 5px rgba(80, 150, 255, 0.75), 0 0 16px rgba(60, 130, 240, 0.45)",
              letterSpacing: "0.03em",
            }}>Magnet</span><span style={{
              color: "#d6f0ff",
              textShadow: "0 0 4px rgba(100, 210, 255, 0.9), 0 0 10px rgba(60, 180, 255, 0.4)",
              letterSpacing: "0.03em",
            }}>OS</span></span>
        ) : (
          <span
            className={cn("leading-none", logoTextSize[size])}
            style={{
              fontFamily: "var(--font-brand, sans-serif)",
              fontWeight: 700,
              letterSpacing: "0.03em",
            }}
          >
            MagnetOS
          </span>
        )
      )}
    </div>
  );
}
