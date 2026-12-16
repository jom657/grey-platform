"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import {
  Bot,
  CheckSquare,
  FolderKanban,
  Home,
  LayoutTemplate,
  PanelLeftClose,
  PanelLeft,
  ChevronRight,
  Shield,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useIsHidden } from "./modules-context";
import { buildSidebarNav, type NavItemDef } from "./sidebar-nav";
import { BrandLogo } from "./brand-logo";
import { SidebarFooter } from "./sidebar-footer";
import { AgencySwitcher, type SwitcherAgency } from "./AgencySwitcher";

const STORAGE_KEY = "sidebar-collapsed";

interface SidebarProps {
  userRole?: string;
  /** CLIENT users see their linked projects directly in the sidebar instead of a generic /projects link. */
  clientProjects?: { id: string; name: string }[];
  /** Team only; the switcher hides itself with fewer than two. */
  agencies?: SwitcherAgency[];
  agencyScope?: string | null;
  /** What the selected agency has; null means no limit. */
  enabledFeatures?: string[] | null;
  /** The switcher is on a white-label agency (not the house agency): company-only entries drop out. */
  whiteLabelView?: boolean;
}

// ─── Nav item ──────────────────────────────────────────────────────────────────

function NavItem({
  href,
  icon: Icon,
  title,
  isActive,
  collapsed,
  depth = 0,
  onClick,
  dataTour,
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  isActive: boolean;
  collapsed?: boolean;
  depth?: number;
  onClick?: () => void;
  dataTour?: string;
}) {
  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Link href={href} onClick={onClick} data-tour={dataTour} className="block">
            <span
              className={cn(
                "flex h-8 w-8 mx-auto items-center justify-center rounded-lg transition-all duration-150",
                isActive
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-sidebar-foreground/65 hover:bg-sidebar-accent/80 hover:text-sidebar-foreground"
              )}
            >
              <Icon className="h-[15px] w-[15px] stroke-[1.5]" />
            </span>
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={12} className="text-xs">
          {title}
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Link href={href} onClick={onClick} data-tour={dataTour} className="block">
      <span
        className={cn(
          "flex items-center gap-2.5 rounded-md transition-all duration-150 border border-transparent",
          depth === 0 ? "px-3 py-[7px]" : "pl-7 pr-3 py-[6.5px]",
          isActive
            ? "sidebar-active-highlight bg-sidebar-accent text-sidebar-accent-foreground font-semibold"
            : "text-sidebar-foreground/78 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground font-normal"
        )}
      >
        <Icon
          className={cn(
            "shrink-0 stroke-[1.5]",
            depth === 0 ? "h-[15px] w-[15px]" : "h-[14px] w-[14px]",
            isActive ? "text-sidebar-primary" : "text-sidebar-foreground/60"
          )}
        />
        <span
          className={cn(
            "truncate leading-none text-[13px]"
          )}
        >
          {title}
        </span>
      </span>
    </Link>
  );
}

// ─── Section label — uppercase, tracked, premium SaaS style ──────────────────

function SectionLabel({ children, first = false }: { children: React.ReactNode; first?: boolean }) {
  return (
    <p
      className={cn(
        "px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-sidebar-foreground/58 select-none",
        first ? "pt-2" : "pt-6"
      )}
    >
      {children}
    </p>
  );
}

// ─── Sidebar ───────────────────────────────────────────────────────────────────

export function Sidebar({ userRole, clientProjects = [], agencies = [], agencyScope = null, enabledFeatures = null, whiteLabelView }: SidebarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeTab = searchParams.get("tab");
  const [collapsed, setCollapsed] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const isAdminOrManager = userRole === "ADMIN" || userRole === "MANAGER";
  const isAdmin = userRole === "ADMIN";
  const isClient = userRole === "CLIENT";
  // AI features are available to the whole internal team (admins,
  // managers, and members) — only CLIENT users are excluded.
  const canAccessAi = !isClient;
  // Viewing a white-label agency: Billing, Settings, the Agents menu and project
  // management are for our own company, so they drop out (the pages also refuse
  // direct links).
  const isWhiteLabelView = whiteLabelView ?? enabledFeatures !== null;
  // Admins get all of Settings; the rest of the team only manages agencies.
  const showSettings = !isClient && !isWhiteLabelView;
  // Modules hidden for now (src/lib/platform/modules.ts): their entries drop out,
  // and a group with nothing left drops out with them.
  const isHidden = useIsHidden();
  // With the AI Agents pages hidden only Automations remains: a flat entry, no dropdown.
  const flatAi = isWhiteLabelView || isHidden("/agents");
  const isAgentsActive = pathname.startsWith("/agents");
  const isSettingsActive = pathname.startsWith("/admin");

  useEffect(() => {
    if (pathname.startsWith("/agents")) setAgentsOpen(true);
    if (pathname.startsWith("/admin")) setSettingsOpen(true);
  }, [pathname]);

  useEffect(() => {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (stored === "true") setCollapsed(true);
    setMounted(true);
  }, []);

  useEffect(() => {
    const handler = () => setMobileOpen((prev) => !prev);
    window.addEventListener("toggle-mobile-sidebar", handler);
    return () => window.removeEventListener("toggle-mobile-sidebar", handler);
  }, []);

  const toggle = () => {
    setCollapsed((prev) => {
      const next = !prev;
      sessionStorage.setItem(STORAGE_KEY, String(next));
      return next;
    });
  };

  const homeItem: NavItemDef = {
    title: "Home",
    href: "/dashboard",
    icon: Home,
    dataTour: "nav-home",
  };

  // CLIENT users see their linked projects listed directly (no generic
  // /projects entry) plus My Tasks for personal assignments. Internal team
  // keeps the original PM nav.
  const pmItems: NavItemDef[] = isWhiteLabelView
    ? []
    : isClient
    ? [
        {
          title: "My Tasks",
          href: "/my-tasks",
          icon: CheckSquare,
          dataTour: "nav-my-tasks",
        },
        ...clientProjects.map((p) => ({
          title: p.name,
          href: `/projects/${p.id}`,
          icon: FolderKanban,
          dataTour: `nav-project-${p.id}`,
        })),
      ]
    : [
        { title: "My Tasks", href: "/my-tasks", icon: CheckSquare },
        { title: "Projects", href: "/projects", icon: FolderKanban },
        ...(isAdminOrManager
          ? [{ title: "Templates", href: "/templates", icon: LayoutTemplate }]
          : []),
      ];

  const { accountItems, analyticsItems, agentChildren, toolsItems, primary, troubleshoot, settings } = buildSidebarNav({
    userRole,
    hasClientProjects: clientProjects.length > 0,
    enabledFeatures,
    whiteLabelView: isWhiteLabelView,
    isHidden,
    agencyView: !isClient && agencyScope != null,
  });

  // Team menus (agency-first): primary, Troubleshoot, Settings. Automations is
  // the only AI entry left and sits with Troubleshoot.
  const troubleshootItems: NavItemDef[] = [...troubleshoot, ...(canAccessAi ? agentChildren : [])];
  const teamHrefs = [...primary, ...troubleshootItems, ...settings].map((i) => i.href);
  // Active = exact match, or the longest href that is a path prefix of the page.
  function isTeamItemActive(href: string): boolean {
    if (pathname === href) return true;
    if (!pathname.startsWith(`${href}/`)) return false;
    return !teamHrefs.some((h) => h.length > href.length && (pathname === h || pathname.startsWith(`${h}/`)));
  }

  if (!mounted) {
    return (
      <div className="hidden md:block md:w-[52px] shrink-0 border-r border-sidebar-border bg-sidebar sidebar-panel" />
    );
  }

  // Active-state helpers shared by NavContent + CollapsedNav so the
  // logic stays in one place. `analyticsItems` may carry an `?tab=...`
  // suffix (CLIENT shortcut into their project's Analytics tab); we
  // match the path-portion AND the tab query when present, and we
  // suppress the parent project's row when a more-specific analytics
  // shortcut is the active entry.
  function isAnalyticsItemActive(href: string): boolean {
    const [pathPart, queryPart] = href.split("?");
    const targetTab = queryPart
      ? new URLSearchParams(queryPart).get("tab")
      : null;
    return (
      pathname === pathPart &&
      (targetTab == null || activeTab === targetTab)
    );
  }

  function isPmItemActive(href: string): boolean {
    const isProjectRow = href.startsWith("/projects/");
    if (!isProjectRow) return pathname === href;
    const matches = pathname === href || pathname.startsWith(`${href}/`);
    if (!matches) return false;
    // If an analytics shortcut targets this same project, defer the
    // active highlight to it when ?tab=analytics is set.
    const moreSpecific = analyticsItems.some((a) =>
      a.href.startsWith(`${href}?`)
    );
    if (moreSpecific && activeTab === "analytics") return false;
    return true;
  }

  // ─── Expanded nav content ─────────────────────────────────────────────────────

  function NavContent({ onNavigate }: { onNavigate?: () => void }) {
    if (!isClient) {
      return (
        <div className="px-2 pb-4">
          <div className="pt-3">
            <AgencySwitcher agencies={agencies} current={agencyScope} />
          </div>
          <div className="pt-4 space-y-[1px]">
            {primary.map((item) => (
              <NavItem key={item.href} href={item.href} icon={item.icon} title={item.title} isActive={isTeamItemActive(item.href)} onClick={onNavigate} />
            ))}
          </div>
          {troubleshootItems.length > 0 && (
            <>
              <SectionLabel>Troubleshoot</SectionLabel>
              <div className="space-y-[1px]">
                {troubleshootItems.map((item) => (
                  <NavItem key={item.href} href={item.href} icon={item.icon} title={item.title} isActive={isTeamItemActive(item.href)} onClick={onNavigate} />
                ))}
              </div>
            </>
          )}
          {showSettings && settings.length > 0 && (
            <>
              <div className="my-4 mx-1 h-px bg-sidebar-border/70" />
              <div className="space-y-[1px]">
                <button
                  onClick={() => setSettingsOpen((o) => !o)}
                  className={cn(
                    "w-full flex items-center gap-2 rounded-md px-3 py-[6px] transition-all duration-150",
                    isSettingsActive ? "text-sidebar-foreground/88" : "text-sidebar-foreground/55 hover:text-sidebar-foreground/80"
                  )}
                >
                  <Shield className={cn("h-[12px] w-[12px] shrink-0 stroke-[1.8]", isSettingsActive ? "text-sidebar-primary/80" : "text-sidebar-foreground/50")} />
                  <span className="flex-1 text-left text-[10px] font-semibold uppercase tracking-[0.12em] leading-none">Settings</span>
                  <ChevronRight className={cn("h-3 w-3 shrink-0 stroke-[1.5] text-sidebar-foreground/45 transition-transform duration-200", settingsOpen && "rotate-90")} />
                </button>
                {settingsOpen && (
                  <div className="space-y-[1px]">
                    {settings.map((item) => (
                      <NavItem key={item.href} href={item.href} icon={item.icon} title={item.title} isActive={isTeamItemActive(item.href)} depth={1} onClick={onNavigate} />
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      );
    }
    return (
      <div className="px-2 pb-4">
        <div className="pt-3">
          <AgencySwitcher agencies={agencies} current={agencyScope} />
        </div>

        {/* Home — standalone, first item. Top padding matches the section-label
            `pt-6` so the gap above Home equals the gap below it (to PM label). */}
        <div className="pt-6 space-y-[1px]">
          <NavItem
            href={homeItem.href}
            icon={homeItem.icon}
            title={homeItem.title}
            isActive={pathname === homeItem.href}
            onClick={onNavigate}
            dataTour={homeItem.dataTour}
          />
        </div>

        {/* Project Management (CLIENT users see their linked projects directly here) */}
        {pmItems.length > 0 && (
          <>
            <SectionLabel>{isClient ? "Projects" : "Project Management"}</SectionLabel>
            <div className="space-y-[1px]">
              {pmItems.map((item) => (
                <NavItem
                  key={item.href}
                  href={item.href}
                  icon={item.icon}
                  title={item.title}
                  isActive={isPmItemActive(item.href)}
                  onClick={onNavigate}
                  dataTour={item.dataTour}
                />
              ))}
            </div>
          </>
        )}

        {/* Analytics */}
        {analyticsItems.length > 0 && (
          <>
            <SectionLabel>Client Management</SectionLabel>
            <div className="space-y-[1px]">
              {analyticsItems.map((item) => (
                <NavItem
                  key={item.href}
                  href={item.href}
                  icon={item.icon}
                  title={item.title}
                  isActive={isAnalyticsItemActive(item.href)}
                  onClick={onNavigate}
                  dataTour={item.dataTour}
                />
              ))}
            </div>
          </>
        )}

        {/* Tools — admin/manager automation surfaces */}
        {toolsItems.length > 0 && (
          <>
            <SectionLabel>Tools</SectionLabel>
            <div className="space-y-[1px]">
              {toolsItems.map((item) => (
                <NavItem
                  key={item.href}
                  href={item.href}
                  icon={item.icon}
                  title={item.title}
                  isActive={pathname === item.href}
                  onClick={onNavigate}
                  dataTour={item.dataTour}
                />
              ))}
            </div>
          </>
        )}

        {/* Account — CLIENT-only plan/billing, its own group */}
        {accountItems.length > 0 && (
          <>
            <SectionLabel>Account</SectionLabel>
            <div className="space-y-[1px]">
              {accountItems.map((item) => (
                <NavItem
                  key={item.href}
                  href={item.href}
                  icon={item.icon}
                  title={item.title}
                  isActive={pathname === item.href}
                  onClick={onNavigate}
                  dataTour={item.dataTour}
                />
              ))}
            </div>
          </>
        )}

        {/* AI Features, white-label view: just Automations, no dropdown */}
        {canAccessAi && flatAi && agentChildren.length > 0 && (
          <>
            <SectionLabel>AI Features</SectionLabel>
            <div className="space-y-[1px]">
              {agentChildren.map((item) => (
                <NavItem
                  key={item.href}
                  href={item.href}
                  icon={item.icon}
                  title={item.title}
                  isActive={pathname.startsWith(item.href)}
                  onClick={onNavigate}
                />
              ))}
            </div>
          </>
        )}

        {/* AI Features — entire internal team (excludes CLIENT) */}
        {canAccessAi && !flatAi && (
          <>
            <SectionLabel>AI Features</SectionLabel>
            <div className="space-y-[1px]">
              <button
                onClick={() => setAgentsOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center gap-2.5 rounded-md px-3 py-[7px] text-[13px] leading-none transition-all duration-150 border border-transparent",
                  isAgentsActive
                    ? "sidebar-active-highlight bg-sidebar-accent text-sidebar-accent-foreground font-semibold"
                    : "text-sidebar-foreground/78 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground font-normal"
                )}
              >
                <Bot
                  className={cn(
                    "h-[15px] w-[15px] shrink-0 stroke-[1.5]",
                    isAgentsActive ? "text-sidebar-primary" : "text-sidebar-foreground/60"
                  )}
                />
                <span className="flex-1 text-left">Agents</span>
                <ChevronRight
                  className={cn(
                    "h-3.5 w-3.5 shrink-0 stroke-[1.5] text-sidebar-foreground/45 transition-transform duration-200",
                    agentsOpen && "rotate-90"
                  )}
                />
              </button>

              {agentsOpen && (
                <div className="space-y-[1px]">
                  {agentChildren.map((item) => {
                    const isChildActive =
                      item.href === "/agents"
                        ? pathname === "/agents"
                        : pathname.startsWith(item.href);
                    return (
                      <NavItem
                        key={item.href}
                        href={item.href}
                        icon={item.icon}
                        title={item.title}
                        isActive={isChildActive}
                        depth={1}
                        onClick={onNavigate}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {/* Settings — divider + Shield mother tab */}
        {showSettings && (
          <>
            <div className="my-4 mx-1 h-px bg-sidebar-border/70" />

            <div className="space-y-[1px]">
              <button
                onClick={() => setSettingsOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center gap-2 rounded-md px-3 py-[6px] transition-all duration-150",
                  isSettingsActive
                    ? "text-sidebar-foreground/88"
                    : "text-sidebar-foreground/55 hover:text-sidebar-foreground/80"
                )}
              >
                <Shield
                  className={cn(
                    "h-[12px] w-[12px] shrink-0 stroke-[1.8]",
                    isSettingsActive ? "text-sidebar-primary/80" : "text-sidebar-foreground/50"
                  )}
                />
                <span className="flex-1 text-left text-[10px] font-semibold uppercase tracking-[0.12em] leading-none">
                  Settings
                </span>
                <ChevronRight
                  className={cn(
                    "h-3 w-3 shrink-0 stroke-[1.5] text-sidebar-foreground/45 transition-transform duration-200",
                    settingsOpen && "rotate-90"
                  )}
                />
              </button>

              {settingsOpen && (
                <div className="space-y-[1px]">
                  {settings.map((item) => (
                    <NavItem
                      key={item.href}
                      href={item.href}
                      icon={item.icon}
                      title={item.title}
                      isActive={pathname === item.href}
                      depth={1}
                      onClick={onNavigate}
                    />
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  // ─── Collapsed icon strip ─────────────────────────────────────────────────────

  function CollapsedNav() {
    if (!isClient) {
      return (
        <div className="px-[7px] pt-1 space-y-0.5">
          <AgencySwitcher agencies={agencies} current={agencyScope} collapsed />
          {[...primary, ...troubleshootItems, ...(showSettings ? settings : [])].map((item) => (
            <NavItem key={item.href} href={item.href} icon={item.icon} title={item.title} isActive={isTeamItemActive(item.href)} collapsed />
          ))}
        </div>
      );
    }
    return (
      <div className="px-[7px] pt-1 space-y-0.5">
        <AgencySwitcher agencies={agencies} current={agencyScope} collapsed />
        <NavItem
          href={homeItem.href}
          icon={homeItem.icon}
          title={homeItem.title}
          isActive={pathname === homeItem.href}
          collapsed
          dataTour={homeItem.dataTour}
        />
        {pmItems.map((item) => (
          <NavItem
            key={item.href}
            href={item.href}
            icon={item.icon}
            title={item.title}
            isActive={isPmItemActive(item.href)}
            collapsed
            dataTour={item.dataTour}
          />
        ))}
        {analyticsItems.map((item) => (
          <NavItem
            key={item.href}
            href={item.href}
            icon={item.icon}
            title={item.title}
            isActive={isAnalyticsItemActive(item.href)}
            collapsed
            dataTour={item.dataTour}
          />
        ))}
        {toolsItems.map((item) => (
          <NavItem
            key={item.href}
            href={item.href}
            icon={item.icon}
            title={item.title}
            isActive={pathname === item.href}
            collapsed
            dataTour={item.dataTour}
          />
        ))}
        {accountItems.map((item) => (
          <NavItem
            key={item.href}
            href={item.href}
            icon={item.icon}
            title={item.title}
            isActive={pathname === item.href}
            collapsed
            dataTour={item.dataTour}
          />
        ))}

        {canAccessAi && flatAi && agentChildren.length > 0 && (
          <>
            <div className="my-2 mx-0.5 h-px bg-sidebar-border/60" />
            {agentChildren.map((item) => (
              <NavItem
                key={item.href}
                href={item.href}
                icon={item.icon}
                title={item.title}
                isActive={pathname.startsWith(item.href)}
                collapsed
              />
            ))}
          </>
        )}

        {canAccessAi && !flatAi && (
          <>
            <div className="my-2 mx-0.5 h-px bg-sidebar-border/60" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Link href="/agents" className="block">
                  <span
                    className={cn(
                      "flex h-8 w-8 mx-auto items-center justify-center rounded-lg transition-all duration-150",
                      isAgentsActive
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-sidebar-foreground/40 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground/80"
                    )}
                  >
                    <Bot className="h-[15px] w-[15px] stroke-[1.5]" />
                  </span>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={12} className="text-xs">
                Agents
              </TooltipContent>
            </Tooltip>
          </>
        )}

        {showSettings && (
          <>
            <div className="my-2 mx-0.5 h-px bg-sidebar-border/60" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Link href={isAdmin ? "/admin/users" : "/admin/agencies"} className="block">
                  <span
                    className={cn(
                      "flex h-8 w-8 mx-auto items-center justify-center rounded-lg transition-all duration-150",
                      isSettingsActive
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-sidebar-foreground/40 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground/80"
                    )}
                  >
                    <Shield className="h-[15px] w-[15px] stroke-[1.8]" />
                  </span>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={12} className="text-xs">
                Settings
              </TooltipContent>
            </Tooltip>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      {/* Mobile drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className="w-[240px] p-0 flex flex-col bg-sidebar sidebar-panel border-r border-sidebar-border"
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex h-14 shrink-0 items-center px-3">
            <Link
              href="/dashboard"
              onClick={() => setMobileOpen(false)}
              className="flex items-center min-w-0"
            >
              <BrandLogo variant="full" size="sm" markPx={44} onDark tagline={isClient ? "CLIENT PORTAL" : "PLATFORM"} />
            </Link>
          </div>
          <div
            aria-hidden
            className="h-px shrink-0 bg-gradient-to-r from-transparent via-primary/35 to-transparent dark:via-primary/40"
          />
          <ScrollArea className="flex-1 min-h-0">
            <NavContent onNavigate={() => setMobileOpen(false)} />
          </ScrollArea>
          {/* Utility cluster + user menu — pinned to the bottom of the
              drawer so the mobile drawer mirrors the desktop sidebar's
              chrome layout. */}
          <SidebarFooter collapsed={false} />
        </SheetContent>
      </Sheet>

      {/* Desktop sidebar */}
      <TooltipProvider delayDuration={0}>
        <div
          className={cn(
            "hidden border-r border-sidebar-border bg-sidebar sidebar-panel md:flex md:flex-col shrink-0 overflow-hidden",
            "transition-[width] duration-200 ease-in-out",
            collapsed ? "md:w-[52px]" : "md:w-[210px]"
          )}
        >
          {/* Header — brand + collapse control.
              Expanded: h-14 row, [logo + MagnetOS] flex-1, collapse btn right.
              Collapsed: h-14 row showing the glowing logo mark (clickable
              → /dashboard), then a thin row below it for the expand button. */}
          {collapsed ? (
            <>
              <div className="flex h-14 shrink-0 items-center justify-center px-[7px]">
                <Link
                  href="/dashboard"
                  className="flex items-center transition-opacity hover:opacity-85"
                  aria-label="Go to dashboard"
                >
                  <BrandLogo variant="compact" markPx={34} onDark />
                </Link>
              </div>
              <div className="flex shrink-0 items-center justify-center py-1.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={toggle}
                      className="h-7 w-7 rounded-lg text-sidebar-foreground/45 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground/80 shrink-0"
                    >
                      <PanelLeft className="h-3.5 w-3.5 stroke-[1.5]" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right" sideOffset={12} className="text-xs">
                    Expand
                  </TooltipContent>
                </Tooltip>
              </div>
            </>
          ) : (
            <div className="flex h-14 shrink-0 items-center gap-2 px-3">
              <Link
                href="/dashboard"
                className="flex items-center min-w-0 flex-1 transition-opacity hover:opacity-85"
              >
                <BrandLogo variant="full" size="sm" markPx={44} onDark tagline={isClient ? "CLIENT PORTAL" : "PLATFORM"} />
              </Link>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={toggle}
                    className="h-7 w-7 rounded-lg text-sidebar-foreground/45 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground/80 shrink-0"
                  >
                    <PanelLeftClose className="h-3.5 w-3.5 stroke-[1.5]" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={12} className="text-xs">
                  Collapse
                </TooltipContent>
              </Tooltip>
            </div>
          )}

          <div
            aria-hidden
            className="h-px shrink-0 bg-gradient-to-r from-transparent via-primary/35 to-transparent dark:via-primary/40"
          />

          <ScrollArea className="flex-1 min-h-0">
            {collapsed ? <CollapsedNav /> : <NavContent />}
          </ScrollArea>

          {/* Utility cluster + user menu — pinned to the bottom of the
              sidebar so the entire app chrome lives in one column. The
              app's old top navbar (which hosted these) has been
              retired in favor of full-height main content. */}
          <SidebarFooter collapsed={collapsed} />
        </div>
      </TooltipProvider>
    </>
  );
}
