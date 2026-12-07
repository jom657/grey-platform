// The client page's tab row: an underlined row of links (server-rendered, the tab lives in ?tab=).
// Each link asks before leaving unsaved report edits (GuardedTabLink).
import { GuardedTabLink } from "./GuardedTabLink";
import { cn } from "@/lib/utils";
import type { ClientTab } from "@/lib/agency-workspace/client-setup";

/** `base?<defined keep params>&tab=<tab>`; values are escaped. */
export function clientTabHref(base: string, tab: ClientTab, keep: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(keep)) if (v !== undefined) q.set(k, v);
  q.set("tab", tab);
  return `${base}?${q.toString()}`;
}

export function ClientPageTabs({
  tabs,
  active,
  hrefFor,
}: {
  tabs: { key: ClientTab; label: string; badge?: string }[];
  active: ClientTab;
  hrefFor: (t: ClientTab) => string;
}) {
  return (
    <nav aria-label="Client page" className="mt-5 flex gap-1 overflow-x-auto border-b border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <GuardedTabLink
            key={t.key}
            current={on}
            href={hrefFor(t.key)}
            aria-current={on ? "page" : undefined}
            className={cn(
              "-mb-px flex min-h-[44px] items-center gap-2 whitespace-nowrap border-b-2 px-3.5 font-medium",
              on ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.badge && <span className="rounded-full border border-border bg-muted px-2 text-xs text-muted-foreground">{t.badge}</span>}
          </GuardedTabLink>
        );
      })}
    </nav>
  );
}
