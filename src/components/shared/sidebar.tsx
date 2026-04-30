"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import {
  Bot,
  CheckSquare,
  FolderKanban,
  Home,
  LayoutTemplate,
  PanelLeftClose,
  PanelLeft,
  ChevronDown,
  Users,
  Building2,
  Settings,
  MessageSquareMore,
  Key,
  BookOpen,
  Zap,
  ListTodo,
  KeyRound,
  HelpCircle,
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

const STORAGE_KEY = "sidebar-collapsed";

interface NavItemDef {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface SidebarProps {
  userRole?: string;
}

function NavItem({
  href,
  icon: Icon,
  title,
  isActive,
  collapsed,
  indent = false,
  onClick,
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  isActive: boolean;
  collapsed?: boolean;
  indent?: boolean;
  onClick?: () => void;
}) {
  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Link href={href} onClick={onClick}>
            <span
              className={cn(
                "flex h-9 w-full items-center justify-center rounded-lg transition-all duration-200",
                isActive
                  ? "bg-white/10 text-white"
                  : "text-white/45 hover:bg-white/5 hover:text-white/80"
              )}
            >
              <Icon className="h-[18px] w-[18px]" />
            </span>
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>
          {title}
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Link href={href} onClick={onClick}>
      <span
        className={cn(
          "flex items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] font-medium transition-all duration-150",
          indent && "pl-8",
          isActive
            ? "bg-white/10 text-white"
            : "text-white/50 hover:bg-white/[0.06] hover:text-white/85"
        )}
      >
        <Icon className={cn("shrink-0", indent ? "h-3.5 w-3.5" : "h-[17px] w-[17px]")} />
        <span className="truncate leading-none">{title}</span>
      </span>
    </Link>
  );
}

export function Sidebar({ userRole }: SidebarProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(true);

  const isAdminOrManager = userRole === "ADMIN" || userRole === "MANAGER";
  const isAdmin = userRole === "ADMIN";
  const agentsEnabled = process.env.NEXT_PUBLIC_AGENTS_ENABLED === "true";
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

  const pmItems: NavItemDef[] = [
    { title: "Dashboard", href: "/dashboard", icon: Home },
    { title: "My Tasks", href: "/my-tasks", icon: CheckSquare },
    { title: "Projects", href: "/projects", icon: FolderKanban },
    ...(isAdminOrManager
      ? [{ title: "Templates", href: "/templates", icon: LayoutTemplate }]
      : []),
  ];

  const agentChildren: NavItemDef[] = [
    { title: "Clients", href: "/agents", icon: Bot },
    { title: "Skills", href: "/agents/skills", icon: Zap },
    { title: "Tasks", href: "/agents/tasks", icon: ListTodo },
    { title: "API Keys", href: "/agents/settings/api-keys", icon: KeyRound },
    { title: "Documentation", href: "/agents/help", icon: HelpCircle },
  ];

  const settingsItems: NavItemDef[] = [
    { title: "Users", href: "/admin/users", icon: Users },
    { title: "Departments", href: "/admin/departments", icon: Building2 },
    { title: "System", href: "/admin/settings", icon: Settings },
    { title: "WhatsApp", href: "/admin/whatsapp", icon: MessageSquareMore },
    { title: "API Keys", href: "/admin/api-keys", icon: Key },
    { title: "API Docs", href: "/admin/api-docs", icon: BookOpen },
  ];

  if (!mounted) {
    return <div className="hidden md:block md:w-16 border-r" />;
  }

  // ─── Section label ────────────────────────────────────────────────────────

  const SectionLabel = ({ label }: { label: string }) => (
    <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-white/25">
      {label}
    </p>
  );

  // ─── Divider (only used before Settings) ─────────────────────────────────

  const Divider = () => (
    <div className="my-3 px-3">
      <div className="h-px bg-white/[0.07]" />
    </div>
  );

  // ─── Menu section (PM + AI together, no divider between them) ────────────

  const menuSection = (onNavigate?: () => void) => (
    <div className="px-2 py-2 space-y-0.5">
      <SectionLabel label="Menu" />

      {/* PM items */}
      {pmItems.map((item) => (
        <NavItem
          key={item.href}
          href={item.href}
          icon={item.icon}
          title={item.title}
          isActive={pathname === item.href}
          onClick={onNavigate}
        />
      ))}

      {/* AI Features (admin/manager only) */}
      {isAdminOrManager && agentsEnabled && (
        <>
          {/* Agents collapsible parent */}
          <button
            onClick={() => setAgentsOpen((o) => !o)}
            className={cn(
              "w-full flex items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] font-medium transition-all duration-150",
              isAgentsActive
                ? "text-white/90"
                : "text-white/50 hover:bg-white/[0.06] hover:text-white/85"
            )}
          >
            <Bot className="h-[17px] w-[17px] shrink-0" />
            <span className="flex-1 text-left truncate leading-none">Agents</span>
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 shrink-0 text-white/30 transition-transform duration-200",
                agentsOpen ? "rotate-0" : "-rotate-90"
              )}
            />
          </button>
          {agentsOpen && (
            <div className="space-y-0.5">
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
                    indent
                    onClick={onNavigate}
                  />
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );

  // ─── Settings section (admin only, with Shield icon as "mother tab") ──────

  const settingsSection = (onNavigate?: () => void) => (
    <div className="px-2 py-2 space-y-0.5">
      {/* Settings parent button — acts as both label and toggle */}
      <button
        onClick={() => setSettingsOpen((o) => !o)}
        className={cn(
          "w-full flex items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] font-semibold transition-all duration-150",
          isSettingsActive
            ? "text-white/90"
            : "text-white/35 hover:bg-white/[0.06] hover:text-white/70"
        )}
      >
        <Shield className="h-[17px] w-[17px] shrink-0" />
        <span className="flex-1 text-left truncate leading-none tracking-wide uppercase text-[10px] font-semibold">
          Settings
        </span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-white/25 transition-transform duration-200",
            settingsOpen ? "rotate-0" : "-rotate-90"
          )}
        />
      </button>
      {settingsOpen && (
        <div className="space-y-0.5">
          {settingsItems.map((item) => (
            <NavItem
              key={item.href}
              href={item.href}
              icon={item.icon}
              title={item.title}
              isActive={pathname === item.href}
              onClick={onNavigate}
            />
          ))}
        </div>
      )}
    </div>
  );

  // ─── Mobile nav ───────────────────────────────────────────────────────────

  const mobileNav = (
    <ScrollArea className="flex-1">
      {menuSection(() => setMobileOpen(false))}
      {isAdmin && (
        <>
          <Divider />
          {settingsSection(() => setMobileOpen(false))}
        </>
      )}
    </ScrollArea>
  );

  // ─── Desktop collapsed menu section ──────────────────────────────────────

  const collapsedMenuSection = (
    <div className="px-2 py-2 space-y-0.5">
      {pmItems.map((item) => (
        <NavItem
          key={item.href}
          href={item.href}
          icon={item.icon}
          title={item.title}
          isActive={pathname === item.href}
          collapsed
        />
      ))}
      {isAdminOrManager && agentsEnabled && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Link href="/agents">
              <span
                className={cn(
                  "flex h-9 w-full items-center justify-center rounded-lg transition-all duration-200",
                  isAgentsActive
                    ? "bg-white/10 text-white"
                    : "text-white/45 hover:bg-white/5 hover:text-white/80"
                )}
              >
                <Bot className="h-[18px] w-[18px]" />
              </span>
            </Link>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            Agents
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );

  // ─── Desktop collapsed settings section ──────────────────────────────────

  const collapsedSettingsSection = isAdmin ? (
    <div className="px-2 py-2">
      <Tooltip>
        <TooltipTrigger asChild>
          <Link href="/admin/users">
            <span
              className={cn(
                "flex h-9 w-full items-center justify-center rounded-lg transition-all duration-200",
                isSettingsActive
                  ? "bg-white/10 text-white"
                  : "text-white/45 hover:bg-white/5 hover:text-white/80"
              )}
            >
              <Shield className="h-[18px] w-[18px]" />
            </span>
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>
          Settings
        </TooltipContent>
      </Tooltip>
    </div>
  ) : null;

  // ─── Desktop nav ──────────────────────────────────────────────────────────

  const desktopNav = (
    <ScrollArea className="flex-1">
      {collapsed ? collapsedMenuSection : menuSection()}
      {isAdmin && (
        <>
          <Divider />
          {collapsed ? collapsedSettingsSection : settingsSection()}
        </>
      )}
    </ScrollArea>
  );

  return (
    <>
      {/* Mobile drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-[240px] p-0 flex flex-col bg-sidebar border-r border-white/[0.06]">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex h-14 items-center px-4 border-b border-white/[0.06] shrink-0">
            <span className="text-sm font-semibold tracking-tight text-white">MagnetOS</span>
          </div>
          {mobileNav}
        </SheetContent>
      </Sheet>

      {/* Desktop sidebar */}
      <TooltipProvider delayDuration={0}>
        <div
          className={cn(
            "hidden border-r border-white/[0.06] bg-sidebar md:flex md:flex-col overflow-hidden transition-all duration-300 ease-in-out",
            collapsed ? "md:w-[60px]" : "md:w-[210px]"
          )}
        >
          {/* Toggle */}
          <div
            className={cn(
              "flex h-10 items-center shrink-0 px-2",
              collapsed ? "justify-center" : "justify-end"
            )}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-white/30 hover:text-white/70 hover:bg-white/[0.06]"
                  onClick={toggle}
                >
                  {collapsed ? (
                    <PanelLeft className="h-4 w-4" />
                  ) : (
                    <PanelLeftClose className="h-4 w-4" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={8}>
                {collapsed ? "Expand sidebar" : "Collapse sidebar"}
              </TooltipContent>
            </Tooltip>
          </div>

          {desktopNav}
        </div>
      </TooltipProvider>
    </>
  );
}
