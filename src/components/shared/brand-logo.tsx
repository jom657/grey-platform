import Image from "next/image";
import { cn } from "@/lib/utils";

interface BrandLogoProps {
  variant?: "full" | "compact";
  size?: "sm" | "md" | "lg";
  className?: string;
}

export function BrandLogo({ variant = "full", size = "md", className }: BrandLogoProps) {
  const logoSize = {
    sm: 28,
    md: 36,
    lg: 56,
  };

  const logoTextSize = {
    sm: "text-xs",
    md: "text-sm",
    lg: "text-base",
  };

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div
        className="shrink-0 rounded-full overflow-hidden"
        style={{ width: logoSize[size], height: logoSize[size] }}
      >
        <Image
          src="/logo.png"
          alt="Magnet Marketing"
          width={logoSize[size]}
          height={logoSize[size]}
          className="scale-150 object-cover w-full h-full"
          priority
        />
      </div>

      {/* Full text - only shown in full variant */}
      {variant === "full" && (
        <div className="flex flex-col leading-none">
          <span className={cn("font-semibold", logoTextSize[size])}>
            Task Tracker
          </span>
          <span className={cn("text-muted-foreground", logoTextSize[size === "lg" ? "md" : "sm"])}>
            Magnet Marketing
          </span>
        </div>
      )}
    </div>
  );
}
