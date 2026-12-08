"use client";

// The agency portal's sidebar: the agency's own brand on top, Clients and Analytics below.
// Same look as the team's dashboard sidebar (sidebar tokens, .sidebar-panel), with a drawer
// below md. Nothing here names the platform.
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { PortalSignOut } from "./PortalSignOut";
import { isPortalNavActive, portalNav } from "./portal-nav";

export { isPortalNavActive, portalNav };
export type { PortalNavItem } from "./portal-nav";

function Brand({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- agency logo is an external URL
        <img src={logoUrl} alt={name} className="h-8 w-8 shrink-0 rounded-lg object-contain" />
      ) : (
        <div className="brand-mark flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-sm font-bold text-primary ring-1 ring-inset ring-primary/25">
          {name.trim().charAt(0).toUpperCase()}
        </div>
      )}
      <span className="truncate text-sm font-semibold tracking-tight text-sidebar-foreground">{name}</span>
    </div>
  );
}

function NavList({ pathname, tasks, team, onNavigate }: { pathname: string; tasks: boolean; team?: { canManage: boolean }; onNavigate?: () => void }) {
  return (
    <nav aria-label="Portal" className="flex flex-col gap-0.5 px-2 py-3">
      {portalNav({ tasks, team }).map(({ title, href, icon: Icon }) => {
        const active = isPortalNavActive(href, pathname);
        return (
          <Link key={href} href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} className="block">
            <span
              className={cn(
                "flex items-center gap-2.5 rounded-md border border-transparent px-3 py-[7px] transition-all duration-150",
                active
                  ? "sidebar-active-highlight bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
                  : "font-normal text-sidebar-foreground/78 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
              )}
            >
              <Icon
                className={cn("h-[15px] w-[15px] shrink-0 stroke-[1.5]", active ? "text-sidebar-primary" : "text-sidebar-foreground/60")}
              />
              <span className="truncate text-[13px] leading-none">{title}</span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

function Divider() {
  return (
    <div
      aria-hidden
      className="h-px shrink-0 bg-gradient-to-r from-transparent via-primary/35 to-transparent dark:via-primary/40"
    />
  );
}

export function PortalSidebar({
  brandName,
  logoUrl,
  showSignOut,
  tasks = false,
  team,
}: {
  brandName: string;
  logoUrl: string | null;
  showSignOut: boolean;
  tasks?: boolean;
  /** Our team working in this agency; adds Accounts and Settings when it can manage. */
  team?: { canManage: boolean };
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  return (
    <>
      {/* Below md: a slim bar with the menu button; the nav opens in a drawer. */}
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-sidebar-border bg-sidebar px-2 sidebar-panel md:hidden">
        <Button variant="ghost" size="icon" aria-label="Open menu" onClick={() => setOpen(true)} className="h-[44px] w-[44px] rounded-xl">
          <Menu className="h-5 w-5" />
        </Button>
        <Brand name={brandName} logoUrl={logoUrl} />
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="left"
          className="flex w-[240px] flex-col border-r border-sidebar-border bg-sidebar p-0 sidebar-panel"
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex h-14 shrink-0 items-center px-3">
            <Brand name={brandName} logoUrl={logoUrl} />
          </div>
          <Divider />
          <div className="min-h-0 flex-1 overflow-y-auto">
            <NavList pathname={pathname} tasks={tasks} team={team} onNavigate={() => setOpen(false)} />
          </div>
          {showSignOut && (
            <div className="shrink-0 border-t border-sidebar-border p-2">
              <PortalSignOut />
            </div>
          )}
        </SheetContent>
      </Sheet>

      <aside className="hidden w-[210px] shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar sidebar-panel md:flex">
        <div className="flex h-14 shrink-0 items-center px-3">
          <Brand name={brandName} logoUrl={logoUrl} />
        </div>
        <Divider />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <NavList pathname={pathname} tasks={tasks} team={team} />
        </div>
        {showSignOut && (
          <div className="shrink-0 border-t border-sidebar-border p-2">
            <PortalSignOut />
          </div>
        )}
      </aside>
    </>
  );
}
