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
import { setAgencyScope } from "@/actions/agencies";
import { cn } from "@/lib/utils";

export type SwitcherAgency = { id: string; name: string };

export function AgencySwitcher({
  agencies,
  current,
  collapsed = false,
}: {
  agencies: SwitcherAgency[];
  current: string | null;
  collapsed?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();

  // Shown from the first agency: the team still needs it to open the agency view.
  if (agencies.length < 1) return null;

  const label = agencies.find((a) => a.id === current)?.name ?? "All agencies";

  // An agency opens that agency's own portal. "All agencies" leaves the portal
  // for the agency list, and elsewhere just refreshes the team page.
  function choose(id: string | null) {
    start(async () => {
      await setAgencyScope(id);
      if (id) router.push("/portal");
      else if (pathname === "/portal" || pathname?.startsWith("/portal/")) router.push("/admin/agencies");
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
          "flex items-center rounded-md border border-sidebar-border text-left transition-colors hover:bg-sidebar-accent/60 disabled:opacity-60",
          collapsed ? "h-8 w-[38px] justify-center" : "w-full gap-2 px-2.5 py-1.5",
          current && "border-primary/40 bg-primary/[0.06]",
        )}
      >
        <Building className="h-3.5 w-3.5 shrink-0 text-sidebar-foreground/60" />
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-sidebar-foreground/90">
              {label}
            </span>
            <ChevronsUpDown className="h-3 w-3 shrink-0 text-sidebar-foreground/50" />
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
