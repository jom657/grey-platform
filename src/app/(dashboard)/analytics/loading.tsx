import { Loader2 } from "lucide-react";

export default function AnalyticsLoading() {
  return (
    <div className="container mx-auto max-w-7xl px-4 md:px-6 py-6 md:py-8 space-y-6">
      <div className="flex items-center gap-3">
        <div className="h-3 w-32 bg-muted/60 rounded animate-pulse" />
        <div className="flex-1 h-px bg-border/60" />
        <div className="h-7 w-32 bg-muted/60 rounded animate-pulse" />
      </div>
      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="h-[130px] rounded-2xl border border-border/70 bg-muted/30 animate-pulse"
          />
        ))}
      </div>
      <div className="flex items-center justify-center py-12 text-muted-foreground text-[12.5px] gap-2">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading analytics…
      </div>
    </div>
  );
}
