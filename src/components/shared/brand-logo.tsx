import { cn } from "@/lib/utils";

interface BrandLogoProps {
  variant?: "full" | "compact";
  size?: "sm" | "md" | "lg";
  className?: string;
}

export function BrandLogo({ variant = "full", size = "md", className }: BrandLogoProps) {
  const sizeClasses = {
    sm: "text-xl",
    md: "text-2xl",
    lg: "text-4xl",
  };

  const logoTextSize = {
    sm: "text-xs",
    md: "text-sm",
    lg: "text-base",
  };

  return (
    <div className={cn("flex items-center gap-2", className)}>
      {/* MM Logo with gradient */}
      <div
        className={cn(
          "font-bold text-brand-gradient tracking-tight",
          sizeClasses[size]
        )}
      >
        MM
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
