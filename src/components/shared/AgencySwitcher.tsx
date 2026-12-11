"use client";

import { useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Building, Check, ChevronsUpDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { setAgencyScope } from "@/actions/agencies";
import { cn } from "@/lib/utils";

export type SwitcherAgency = { id: string; name: string };

/**
 * Where the browser goes after the switcher sets the scope: an agency opens its portal, "All
 * agencies" from a portal page goes to the agency list, and null means stay and refresh (a team
 * page, which only filters by the scope).
 */
export function agencySwitchTarget(id: string | null, pathname: string | null): string | null {
  if (id) return "/portal";
  if (pathname === "/portal" || pathname?.startsWith("/portal/")) return "/admin/agencies";
  return null;
}

/** Sidebar tokens: the switcher sits in the team sidebar and the portal sidebar. */
const SWITCHER_CLASSES = {
  trigger: "border-sidebar-border hover:bg-sidebar-accent/60",
  icon: "text-sidebar-foreground/60",
  label: "text-sidebar-foreground/90",
  chevron: "text-sidebar-foreground/50",
};

export function AgencySwitcher({
  agencies,
  current,
  collapsed = false,
}: {
  agencies: SwitcherAgency[];
  current: string | null;
  collapsed?: boolean;
}) {
  const v = SWITCHER_CLASSES;
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();

  // Shown from the first agency: the team still needs it to open the agency view.
  if (agencies.length < 1) return null;

  const label = agencies.find((a) => a.id === current)?.name ?? "All agencies";

  // An agency opens that agency's own portal. "All agencies" leaves the portal
  // for the agency list, and elsewhere just refreshes the team page.
  //
  // Entering or leaving the portal is a full page load (agencySwitchTarget): nothing from the
  // previous agency (client state, router cache, an in-flight render) can reach the next
  // one, and the new page renders once. A failed switch shows a toast instead of the app's
  // error screen (an action that throws inside a transition goes to the error boundary).
  function choose(id: string | null) {
    start(async () => {
      try {
        await setAgencyScope(id);
      } catch {
        toast.error("Couldn't switch agency. Reload the page and try again.");
        return;
      }
      const target = agencySwitchTarget(id, pathname);
      if (target) window.location.assign(target);
      else router.refresh();
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={pending}
        aria-label={`Agency: ${label}. Switch agency`}
        title={collapsed ? label : undefined}
        className={cn(
          "flex items-center rounded-md border text-left transition-colors disabled:opacity-60",
          v.trigger,
          collapsed ? "h-8 w-[38px] justify-center" : "w-full gap-2 px-2.5 py-1.5",
          // A picked agency is marked.
          current && "border-primary/40 bg-primary/[0.06]",
        )}
      >
        <Building className={cn("h-3.5 w-3.5 shrink-0", v.icon)} />
        {!collapsed && (
          <>
            <span className={cn("min-w-0 flex-1 truncate text-[12.5px] font-medium", v.label)}>
              {label}
            </span>
            <ChevronsUpDown className={cn("h-3 w-3 shrink-0", v.chevron)} />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuItem onSelect={() => choose(null)}>
          <span className="flex-1">All agencies</span>
          {!current && <Check className="h-3.5 w-3.5" />}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {agencies.map((a) => (
          <DropdownMenuItem key={a.id} onSelect={() => choose(a.id)}>
            <span className="flex-1 truncate">{a.name}</span>
            {current === a.id && <Check className="h-3.5 w-3.5" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
