"use client";

// The agency portal's sidebar: the agency's own brand on top, Clients and Analytics below.
// Same look as the team's dashboard sidebar (sidebar tokens, .sidebar-panel), with a drawer
// below md. Nothing here names the platform.
import { useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, BookOpen, Menu } from "lucide-react";
import { toast } from "sonner";
import { setAgencyScope } from "@/actions/agencies";
import { AgencySwitcher, type SwitcherAgency } from "@/components/shared/AgencySwitcher";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { PortalSignOut } from "./PortalSignOut";
import { GUIDE_HREF } from "@/components/shared/GuideHelpButton";
import { isPortalNavActive, portalNav, type PortalNav, type PortalNavItem, type PortalNavOptions } from "./portal-nav";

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

function NavLink({ item, pathname, onNavigate }: { item: PortalNavItem; pathname: string; onNavigate?: () => void }) {
  const { title, href, icon: Icon } = item;
  const active = isPortalNavActive(href, pathname);
  return (
    <Link href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} className="block">
      <span
        className={cn(
          "flex items-center gap-2.5 rounded-md border border-transparent px-3 py-[7px] transition-all duration-150",
          active
            ? "sidebar-active-highlight bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
            : "font-normal text-sidebar-foreground/78 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
        )}
      >
        <Icon className={cn("h-[15px] w-[15px] shrink-0 stroke-[1.5]", active ? "text-sidebar-primary" : "text-sidebar-foreground/60")} />
        <span className="truncate text-[13px] leading-none">{title}</span>
      </span>
    </Link>
  );
}

function NavList({ pathname, nav, onNavigate }: { pathname: string; nav: PortalNav; onNavigate?: () => void }) {
  return (
    <nav aria-label="Portal" className="flex flex-col gap-0.5 px-2 py-3">
      {nav.main.map((item) => (
        <NavLink key={item.href} item={item} pathname={pathname} onNavigate={onNavigate} />
      ))}
      {nav.tools.length > 0 && (
        <>
          <p className="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-sidebar-foreground/50">Tools</p>
          {nav.tools.map((item) => (
            <NavLink key={item.href} item={item} pathname={pathname} onNavigate={onNavigate} />
          ))}
        </>
      )}
      <div className="pt-3">
        <NavLink item={nav.settings} pathname={pathname} onNavigate={onNavigate} />
      </div>
    </nav>
  );
}

/** Leaves the portal for the team's agency list: clears the picked agency first. */
export async function goToAllAgencies(push: (href: string) => void) {
  try {
    await setAgencyScope(null);
  } catch {
    // Thrown inside a transition, this would replace the page with the app's error screen.
    toast.error("Couldn't leave this agency. Reload the page and try again.");
    return;
  }
  push("/admin/agencies");
}

function AllAgenciesLink({ onNavigate }: { onNavigate?: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        onNavigate?.();
        start(() => goToAllAgencies(router.push));
      }}
      className="flex w-full items-center gap-2.5 rounded-md border border-transparent px-3 py-[7px] text-left text-[13px] text-sidebar-foreground/78 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground disabled:opacity-60"
    >
      <ArrowLeft className="h-[15px] w-[15px] shrink-0 stroke-[1.5] text-sidebar-foreground/60" />
      <span className="truncate leading-none">All agencies</span>
    </button>
  );
}

/** Top of the sidebar: the team gets the switcher under a "Team view" label, the agency its brand. */
function SidebarHeader({
  brandName,
  logoUrl,
  team,
}: {
  brandName: string;
  logoUrl: string | null;
  team?: { agencies: SwitcherAgency[]; currentAgencyId: string };
}) {
  if (!team) {
    return (
      <div className="flex h-14 shrink-0 items-center px-3">
        <Brand name={brandName} logoUrl={logoUrl} />
      </div>
    );
  }
  return (
    <div className="flex shrink-0 flex-col gap-1 px-3 py-2.5">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-sidebar-foreground/50">Team view</span>
      <AgencySwitcher agencies={team.agencies} current={team.currentAgencyId} />
    </div>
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
  navOptions,
  team,
}: {
  brandName: string;
  logoUrl: string | null;
  showSignOut: boolean;
  /** Plain data from the layout; the nav (with its icons) is built here, on the client. */
  navOptions: PortalNavOptions;
  team?: { agencies: SwitcherAgency[]; currentAgencyId: string };
}) {
  const nav = portalNav(navOptions);
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const footer = (onNavigate?: () => void) => (
    <>
      {nav.allAgencies && (
        <div className="shrink-0 border-t border-sidebar-border p-2">
          <AllAgenciesLink onNavigate={onNavigate} />
          {/* The help guide is linked for the team only, never for agency users. */}
          <a
            href={GUIDE_HREF}
            target="_blank"
            rel="noopener"
            onClick={() => onNavigate?.()}
            className="flex w-full items-center gap-2.5 rounded-md border border-transparent px-3 py-[7px] text-left text-[13px] text-sidebar-foreground/78 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
          >
            <BookOpen className="h-[15px] w-[15px] shrink-0 stroke-[1.5] text-sidebar-foreground/60" />
            <span className="truncate leading-none">Help guide</span>
          </a>
        </div>
      )}
      {showSignOut && (
        <div className="shrink-0 border-t border-sidebar-border p-2">
          <PortalSignOut />
        </div>
      )}
    </>
  );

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
          <SidebarHeader brandName={brandName} logoUrl={logoUrl} team={team} />
          <Divider />
          <div className="min-h-0 flex-1 overflow-y-auto">
            <NavList pathname={pathname} nav={nav} onNavigate={() => setOpen(false)} />
          </div>
          {footer(() => setOpen(false))}
        </SheetContent>
      </Sheet>

      <aside className="hidden w-[210px] shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar sidebar-panel md:flex">
        <SidebarHeader brandName={brandName} logoUrl={logoUrl} team={team} />
        <Divider />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <NavList pathname={pathname} nav={nav} />
        </div>
        {footer()}
      </aside>
    </>
  );
}
