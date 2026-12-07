// Shown in a chart card while its data is still on the way, so a slow read never
// looks like "No data" (one client's Search Console read takes a few seconds).
import { Loader2 } from "lucide-react";

export function LoadingBlock({ height = 120, label = "Loading…" }: { height?: number; label?: string }) {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 text-[13px] text-muted-foreground"
      style={{ minHeight: height }}
    >
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      {label}
    </div>
  );
}
