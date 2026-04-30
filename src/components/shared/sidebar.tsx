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
  ChevronRight,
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

// ─── Nav item ──────────────────────────────────────────────────────────────────

function NavItem({
  href,
  icon: Icon,
  title,
  isActive,
  collapsed,
  depth = 0,
  onClick,
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  isActive: boolean;
  collapsed?: boolean;
  depth?: number;
  onClick?: () => void;
}) {
  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Link href={href} onClick={onClick} className="block">
            <span
              className={cn(
                "flex h-8 w-8 mx-auto items-center justify-center rounded-lg transition-colors duration-150",
                isActive
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-sidebar-foreground/50 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground/90"
              )}
            >
              <Icon className="h-4 w-4 stroke-[1.6]" />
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
    <Link href={href} onClick={onClick} className="block">
      <span
        className={cn(
          "flex items-center gap-2.5 rounded-lg transition-colors duration-150",
          depth === 0 ? "px-2.5 py-[7px]" : "pl-8 pr-2.5 py-[6px]",
          isActive
            ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
            : "text-sidebar-foreground/55 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground/90 font-normal"
        )}
      >
        <Icon
          className={cn(
            "shrink-0 stroke-[1.6]",
            depth === 0 ? "h-4 w-4" : "h-[13px] w-[13px]",
            isActive ? "text-sidebar-primary" : "text-sidebar-foreground/45"
          )}
        />
        <span
          className={cn(
            "truncate leading-none tracking-[-0.01em]",
            depth === 0 ? "text-[13.5px]" : "text-[13px]"
          )}
        >
          {title}
        </span>
      </span>
    </Link>
  );
}

// ─── Section label — normal case, muted, like "Tools" in the reference ─────────

function SectionLabel({ children, first = false }: { children: React.ReactNode; first?: boolean }) {
  return (
    <p
      className={cn(
        "px-2.5 pb-1 text-[11.5px] font-medium tracking-[0.005em] text-sidebar-foreground/35 select-none",
        first ? "pt-1" : "pt-5"
      )}
    >
      {children}
    </p>
  );
}

// ─── Sidebar ───────────────────────────────────────────────────────────────────

export function Sidebar({ userRole }: SidebarProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);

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
    return (
      <div className="hidden md:block md:w-[52px] shrink-0 border-r border-sidebar-border bg-sidebar" />
    );
  }

  // ─── Expanded nav content ─────────────────────────────────────────────────────

  function NavContent({ onNavigate }: { onNavigate?: () => void }) {
    return (
      <div className="px-2 pb-4">

        {/* Project Management */}
        <SectionLabel first>Project Management</SectionLabel>
        <div className="space-y-px">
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
        </div>

        {/* AI Features */}
        {isAdminOrManager && agentsEnabled && (
          <>
            <SectionLabel>AI Features</SectionLabel>
            <div className="space-y-px">
              <button
                onClick={() => setAgentsOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[13.5px] tracking-[-0.01em] transition-colors duration-150",
                  isAgentsActive
                    ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                    : "text-sidebar-foreground/55 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground/90 font-normal"
                )}
              >
                <Bot
                  className={cn(
                    "h-4 w-4 shrink-0 stroke-[1.6]",
                    isAgentsActive ? "text-sidebar-primary" : "text-sidebar-foreground/45"
                  )}
                />
                <span className="flex-1 text-left leading-none">Agents</span>
                <ChevronRight
                  className={cn(
                    "h-3.5 w-3.5 shrink-0 stroke-[1.5] text-sidebar-foreground/25 transition-transform duration-200",
                    agentsOpen && "rotate-90"
                  )}
                />
              </button>

              {agentsOpen && (
                <div className="space-y-px">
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

        {/* Settings — divider + Shield mother tab, collapsed by default */}
        {isAdmin && (
          <>
            <div className="my-4 mx-1 h-px bg-sidebar-border" />

            <div className="space-y-px">
              <button
                onClick={() => setSettingsOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] transition-colors duration-150",
                  isSettingsActive
                    ? "text-sidebar-foreground/70"
                    : "text-sidebar-foreground/30 hover:text-sidebar-foreground/55"
                )}
              >
                <Shield
                  className={cn(
                    "h-[13px] w-[13px] shrink-0 stroke-[1.7]",
                    isSettingsActive ? "text-sidebar-primary/70" : "text-sidebar-foreground/28"
                  )}
                />
                <span className="flex-1 text-left text-[11.5px] font-medium tracking-[0.005em] leading-none">
                  Settings
                </span>
                <ChevronRight
                  className={cn(
                    "h-3 w-3 shrink-0 stroke-[1.5] text-sidebar-foreground/20 transition-transform duration-200",
                    settingsOpen && "rotate-90"
                  )}
                />
              </button>

              {settingsOpen && (
                <div className="space-y-px">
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
          </>
        )}
      </div>
    );
  }

  // ─── Collapsed icon strip ─────────────────────────────────────────────────────

  function CollapsedNav() {
    return (
      <div className="px-[7px] pt-1 space-y-0.5">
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
          <>
            <div className="my-2 mx-0.5 h-px bg-sidebar-border/60" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Link href="/agents" className="block">
                  <span
                    className={cn(
                      "flex h-8 w-8 mx-auto items-center justify-center rounded-lg transition-colors duration-150",
                      isAgentsActive
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-sidebar-foreground/50 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground/90"
                    )}
                  >
                    <Bot className="h-4 w-4 stroke-[1.6]" />
                  </span>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={12} className="text-xs">
                Agents
              </TooltipContent>
            </Tooltip>
          </>
        )}

        {isAdmin && (
          <>
            <div className="my-2 mx-0.5 h-px bg-sidebar-border/60" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Link href="/admin/users" className="block">
                  <span
                    className={cn(
                      "flex h-8 w-8 mx-auto items-center justify-center rounded-lg transition-colors duration-150",
                      isSettingsActive
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-sidebar-foreground/50 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground/90"
                    )}
                  >
                    <Shield className="h-4 w-4 stroke-[1.7]" />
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
          className="w-[220px] p-0 flex flex-col bg-sidebar border-r border-sidebar-border"
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex h-11 items-center px-4 shrink-0 border-b border-sidebar-border/60">
            <span className="text-[13px] font-semibold tracking-tight text-sidebar-foreground/70">
              MagnetOS
            </span>
          </div>
          <ScrollArea className="flex-1 pt-1">
            <NavContent onNavigate={() => setMobileOpen(false)} />
          </ScrollArea>
        </SheetContent>
      </Sheet>

      {/* Desktop sidebar */}
      <TooltipProvider delayDuration={0}>
        <div
          className={cn(
            "hidden border-r border-sidebar-border bg-sidebar md:flex md:flex-col shrink-0 overflow-hidden",
            "transition-[width] duration-200 ease-in-out",
            collapsed ? "md:w-[52px]" : "md:w-[210px]"
          )}
        >
          {/* Toggle */}
          <div
            className={cn(
              "flex h-10 shrink-0 items-center",
              collapsed ? "justify-center px-[7px]" : "justify-end px-2"
            )}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={toggle}
                  className="h-7 w-7 rounded-lg text-sidebar-foreground/25 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground/60"
                >
                  {collapsed
                    ? <PanelLeft className="h-3.5 w-3.5 stroke-[1.5]" />
                    : <PanelLeftClose className="h-3.5 w-3.5 stroke-[1.5]" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={12} className="text-xs">
                {collapsed ? "Expand" : "Collapse"}
              </TooltipContent>
            </Tooltip>
          </div>

          <ScrollArea className="flex-1">
            {collapsed ? <CollapsedNav /> : <NavContent />}
          </ScrollArea>
        </div>
      </TooltipProvider>
    </>
  );
}
