import type { ReactNode } from "react";
import { CheckCircle2, CircleAlert, KeyRound } from "lucide-react";
import { getPlatformBrand } from "@/lib/platform/brand";
import { cn } from "@/lib/utils";

export type ConnectTone = "ready" | "done" | "problem";

const TONE: Record<ConnectTone, { icon: typeof KeyRound; chip: string }> = {
  ready: { icon: KeyRound, chip: "bg-primary/12 text-primary ring-primary/25" },
  done: { icon: CheckCircle2, chip: "bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300" },
  problem: { icon: CircleAlert, chip: "bg-amber-500/12 text-amber-600 ring-amber-500/25 dark:text-amber-300" },
};

/**
 * The page an agency or a client sees from a sign-in link. Neutral: only the
 * platform's own name (PLATFORM_NAME), never Magnet's, since links can be
 * passed along and clients of any agency open them.
 * body is overflow-hidden app-wide, so this wrapper scrolls itself.
 */
export function ConnectShell({ tone, title, children }: { tone: ConnectTone; title: string; children: ReactNode }) {
  const t = TONE[tone];
  const Icon = t.icon;
  const brand = getPlatformBrand().name;
  return (
    <main className="flex h-dvh overflow-y-auto bg-background px-4 py-10 text-foreground">
      <div className="m-auto w-full max-w-md rounded-2xl border border-border/60 bg-card p-8 shadow-xs">
        <span className={cn("flex h-11 w-11 items-center justify-center rounded-xl ring-1 ring-inset", t.chip)}>
          <Icon className="h-5 w-5" />
        </span>
        <h1 className="mt-5 text-xl font-bold tracking-tight">{title}</h1>
        <div className="mt-2 space-y-4 text-sm leading-relaxed text-muted-foreground">{children}</div>
        <p className="mt-6 border-t border-border/60 pt-4 text-xs text-muted-foreground">{brand}</p>
      </div>
    </main>
  );
}
