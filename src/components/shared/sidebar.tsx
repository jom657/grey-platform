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

// ─── Single nav row ────────────────────────────────────────────────────────────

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
          <Link href={href} onClick={onClick}>
            <span
              className={cn(
                "flex h-8 w-8 mx-auto items-center justify-center rounded-md transition-colors duration-100",
                isActive
                  ? "bg-sidebar-accent text-sidebar-foreground"
                  : "text-sidebar-foreground/40 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground/80"
              )}
            >
              <Icon className="h-[15px] w-[15px]" />
            </span>
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={10}>
          {title}
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Link href={href} onClick={onClick}>
      <span
        className={cn(
          "flex items-center gap-2.5 rounded-md py-[6px] text-[13px] font-[450] tracking-[-0.01em] transition-colors duration-100",
          depth === 0 ? "px-3" : "pl-9 pr-3",
          isActive
            ? "bg-sidebar-accent text-sidebar-foreground"
            : "text-sidebar-foreground/55 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground/85"
        )}
      >
        <Icon
          className={cn(
            "shrink-0 stroke-[1.6]",
            depth === 0 ? "h-[15px] w-[15px]" : "h-[13px] w-[13px]"
          )}
        />
        <span className="truncate leading-none">{title}</span>
      </span>
    </Link>
  );
}

// ─── Section label ─────────────────────────────────────────────────────────────

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-3 pt-4 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-sidebar-foreground/30 select-none">
      {children}
    </p>
  );
}

// ─── Thin divider ──────────────────────────────────────────────────────────────

function Divider() {
  return (
    <div className="mx-3 my-2 h-px bg-sidebar-foreground/[0.07]" />
  );
}

// ─── Sidebar ───────────────────────────────────────────────────────────────────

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
    return <div className="hidden md:block md:w-[52px] border-r border-sidebar-border" />;
  }

  // ─── Expanded nav content (shared between mobile + desktop) ───────────────

  function NavContent({ onNavigate }: { onNavigate?: () => void }) {
    return (
      <>
        {/* PROJECT MANAGEMENT */}
        <SectionLabel>Project Management</SectionLabel>
        <div className="space-y-px px-2">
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

        {/* AI FEATURES */}
        {isAdminOrManager && agentsEnabled && (
          <>
            <SectionLabel>AI Features</SectionLabel>
            <div className="space-y-px px-2">
              {/* Agents collapsible row */}
              <button
                onClick={() => setAgentsOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center gap-2.5 rounded-md px-3 py-[6px] text-[13px] font-[450] tracking-[-0.01em] transition-colors duration-100",
                  isAgentsActive
                    ? "bg-sidebar-accent text-sidebar-foreground"
                    : "text-sidebar-foreground/55 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground/85"
                )}
              >
                <Bot className="h-[15px] w-[15px] shrink-0 stroke-[1.6]" />
                <span className="flex-1 text-left leading-none">Agents</span>
                <ChevronRight
                  className={cn(
                    "h-3.5 w-3.5 shrink-0 text-sidebar-foreground/25 transition-transform duration-200",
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

        {/* SETTINGS — divider above, Shield as mother tab */}
        {isAdmin && (
          <>
            <Divider />
            <div className="px-2">
              <button
                onClick={() => setSettingsOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center gap-2.5 rounded-md px-3 py-[6px] transition-colors duration-100",
                  isSettingsActive
                    ? "text-sidebar-foreground/70"
                    : "text-sidebar-foreground/30 hover:text-sidebar-foreground/55"
                )}
              >
                <Shield className="h-[14px] w-[14px] shrink-0 stroke-[1.8]" />
                <span className="flex-1 text-left text-[10.5px] font-semibold uppercase tracking-[0.07em] leading-none">
                  Settings
                </span>
                <ChevronRight
                  className={cn(
                    "h-3 w-3 shrink-0 text-sidebar-foreground/20 transition-transform duration-200",
                    settingsOpen && "rotate-90"
                  )}
                />
              </button>

              {settingsOpen && (
                <div className="mt-px space-y-px">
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
      </>
    );
  }

  // ─── Collapsed icon strip ──────────────────────────────────────────────────

  function CollapsedNav() {
    return (
      <>
        <div className="space-y-0.5 px-1.5 pt-2">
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
        </div>

        {isAdminOrManager && agentsEnabled && (
          <>
            <div className="mx-2 my-2 h-px bg-sidebar-foreground/[0.07]" />
            <div className="px-1.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link href="/agents">
                    <span
                      className={cn(
                        "flex h-8 w-8 mx-auto items-center justify-center rounded-md transition-colors duration-100",
                        isAgentsActive
                          ? "bg-sidebar-accent text-sidebar-foreground"
                          : "text-sidebar-foreground/40 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground/80"
                      )}
                    >
                      <Bot className="h-[15px] w-[15px] stroke-[1.6]" />
                    </span>
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={10}>Agents</TooltipContent>
              </Tooltip>
            </div>
          </>
        )}

        {isAdmin && (
          <>
            <div className="mx-2 my-2 h-px bg-sidebar-foreground/[0.07]" />
            <div className="px-1.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link href="/admin/users">
                    <span
                      className={cn(
                        "flex h-8 w-8 mx-auto items-center justify-center rounded-md transition-colors duration-100",
                        isSettingsActive
                          ? "bg-sidebar-accent text-sidebar-foreground"
                          : "text-sidebar-foreground/40 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground/80"
                      )}
                    >
                      <Shield className="h-[15px] w-[15px] stroke-[1.8]" />
                    </span>
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={10}>Settings</TooltipContent>
              </Tooltip>
            </div>
          </>
        )}
      </>
    );
  }

  return (
    <>
      {/* ── Mobile drawer ──────────────────────────────────────────────────── */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className="w-[220px] p-0 flex flex-col bg-sidebar border-r border-sidebar-border"
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex h-12 items-center px-4 border-b border-sidebar-border/60 shrink-0">
            <span className="text-[13px] font-semibold tracking-tight text-sidebar-foreground/80">
              MagnetOS
            </span>
          </div>
          <ScrollArea className="flex-1 pb-4">
            <NavContent onNavigate={() => setMobileOpen(false)} />
          </ScrollArea>
        </SheetContent>
      </Sheet>

      {/* ── Desktop sidebar ────────────────────────────────────────────────── */}
      <TooltipProvider delayDuration={0}>
        <div
          className={cn(
            "hidden border-r border-sidebar-border bg-sidebar md:flex md:flex-col overflow-hidden transition-[width] duration-250 ease-in-out",
            collapsed ? "md:w-[52px]" : "md:w-[200px]"
          )}
        >
          {/* Toggle button row */}
          <div
            className={cn(
              "flex h-10 shrink-0 items-center px-1.5",
              collapsed ? "justify-center" : "justify-end"
            )}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={toggle}
                  className="h-7 w-7 rounded-md text-sidebar-foreground/30 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground/70"
                >
                  {collapsed
                    ? <PanelLeft className="h-3.5 w-3.5" />
                    : <PanelLeftClose className="h-3.5 w-3.5" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={10}>
                {collapsed ? "Expand" : "Collapse"}
              </TooltipContent>
            </Tooltip>
          </div>

          {/* Nav area */}
          <ScrollArea className="flex-1 pb-4">
            {collapsed ? <CollapsedNav /> : <NavContent />}
          </ScrollArea>
        </div>
      </TooltipProvider>
    </>
  );
}
