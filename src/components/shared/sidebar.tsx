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

// ─── Design tokens ─────────────────────────────────────────────────────────────
//
//  bg         #0d1628  deep navy blue
//  border     #1b2d47  subtle blue border
//  label      #2e4d70  very muted blue — section labels
//  dim        #4a7099  dimmed blue — inactive icons
//  muted      #5b84b0  muted blue — inactive text
//  lit        #9dc4e8  lit blue — hover text
//  bright     #cce4ff  bright white-blue — active text
//  activeBg   #1e3f6e26 translucent blue pill — active bg
//  hoverBg    #1a365c1f translucent — hover bg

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
                "relative flex h-8 w-8 mx-auto items-center justify-center rounded-lg transition-all duration-150",
                isActive
                  ? "text-[#cce4ff]"
                  : "text-[#3e6080] hover:text-[#9dc4e8]"
              )}
              style={isActive ? {
                background: "rgba(30, 65, 120, 0.4)",
                boxShadow: "inset 0 1px 0 rgba(150,200,255,0.08)",
              } : undefined}
            >
              <Icon className="h-[15px] w-[15px] stroke-[1.5]" />
            </span>
          </Link>
        </TooltipTrigger>
        <TooltipContent
          side="right"
          sideOffset={12}
          className="text-[12px] bg-[#0d1628] border-[#1b2d47] text-[#9dc4e8]"
        >
          {title}
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Link href={href} onClick={onClick} className="block">
      <span
        className={cn(
          "flex items-center gap-[9px] rounded-lg transition-all duration-150",
          depth === 0 ? "px-[9px] py-[6px]" : "pl-[31px] pr-[9px] py-[5.5px]",
          isActive
            ? "text-[#cce4ff] font-[400]"
            : "text-[#4e7498] font-[300] hover:text-[#9dc4e8]"
        )}
        style={isActive ? {
          background: "rgba(30, 65, 120, 0.38)",
          boxShadow: "inset 0 1px 0 rgba(140, 195, 255, 0.07)",
        } : undefined}
      >
        <Icon
          className={cn(
            "shrink-0 stroke-[1.5]",
            depth === 0 ? "h-[14px] w-[14px]" : "h-[12px] w-[12px]",
            isActive ? "text-[#7eb8f0]" : "text-[#3a5f80]"
          )}
        />
        <span
          className={cn(
            "truncate leading-none tracking-[-0.01em]",
            depth === 0 ? "text-[13px]" : "text-[12.5px]"
          )}
        >
          {title}
        </span>
      </span>
    </Link>
  );
}

// ─── Section label ─────────────────────────────────────────────────────────────

function SectionLabel({ children, first = false }: { children: React.ReactNode; first?: boolean }) {
  return (
    <p
      className={cn(
        "px-[9px] pb-[4px] text-[10px] font-[500] uppercase tracking-[0.09em] select-none",
        first ? "pt-[4px]" : "pt-[20px]"
      )}
      style={{ color: "#2b4a6e" }}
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
      <div
        className="hidden md:block md:w-[52px] shrink-0 border-r"
        style={{ background: "#0d1628", borderColor: "#1b2d47" }}
      />
    );
  }

  // ─── Expanded nav ─────────────────────────────────────────────────────────────

  function NavContent({ onNavigate }: { onNavigate?: () => void }) {
    return (
      <div className="px-2 pb-4">

        {/* ── Project Management ── */}
        <SectionLabel first>Project Management</SectionLabel>
        <div className="space-y-[1px]">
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

        {/* ── AI Features ── */}
        {isAdminOrManager && agentsEnabled && (
          <>
            <SectionLabel>AI Features</SectionLabel>
            <div className="space-y-[1px]">
              {/* Agents toggle row */}
              <button
                onClick={() => setAgentsOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center gap-[9px] rounded-lg px-[9px] py-[6px] text-[13px] transition-all duration-150",
                  isAgentsActive
                    ? "font-[400] text-[#cce4ff]"
                    : "font-[300] text-[#4e7498] hover:text-[#9dc4e8]"
                )}
                style={isAgentsActive ? {
                  background: "rgba(30, 65, 120, 0.38)",
                  boxShadow: "inset 0 1px 0 rgba(140,195,255,0.07)",
                } : undefined}
              >
                <Bot
                  className="h-[14px] w-[14px] shrink-0 stroke-[1.5]"
                  style={{ color: isAgentsActive ? "#7eb8f0" : "#3a5f80" }}
                />
                <span className="flex-1 text-left leading-none tracking-[-0.01em]">
                  Agents
                </span>
                <ChevronRight
                  className={cn(
                    "h-[12px] w-[12px] shrink-0 stroke-[1.5] transition-transform duration-200",
                    agentsOpen && "rotate-90"
                  )}
                  style={{ color: "#2a4a6a" }}
                />
              </button>

              {agentsOpen && (
                <div className="space-y-[1px] pb-0.5">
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

        {/* ── Settings (mother tab, collapsed by default) ── */}
        {isAdmin && (
          <>
            {/* Divider — only separator in the whole sidebar */}
            <div
              className="my-4 mx-1 h-px"
              style={{ background: "rgba(40, 80, 130, 0.35)" }}
            />

            <div className="space-y-[1px]">
              {/* Mother tab button */}
              <button
                onClick={() => setSettingsOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center gap-[9px] rounded-lg px-[9px] py-[6px] transition-all duration-150",
                  isSettingsActive ? "text-[#5a88b8]" : "text-[#2a4a6a] hover:text-[#4a7099]"
                )}
              >
                <Shield
                  className="h-[13px] w-[13px] shrink-0 stroke-[1.6]"
                  style={{ color: isSettingsActive ? "#4a7fbe" : "#243d5c" }}
                />
                <span className="flex-1 text-left text-[10px] font-[500] uppercase tracking-[0.09em] leading-none">
                  Settings
                </span>
                <ChevronRight
                  className={cn(
                    "h-[11px] w-[11px] shrink-0 stroke-[1.5] transition-transform duration-200",
                    settingsOpen && "rotate-90"
                  )}
                  style={{ color: "#1e3550" }}
                />
              </button>

              {settingsOpen && (
                <div className="space-y-[1px]">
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
      <div className="px-[7px] pt-1 space-y-[2px]">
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
            <div className="my-2.5 mx-1 h-px" style={{ background: "rgba(40, 80, 130, 0.3)" }} />
            <Tooltip>
              <TooltipTrigger asChild>
                <Link href="/agents" className="block">
                  <span
                    className={cn(
                      "flex h-8 w-8 mx-auto items-center justify-center rounded-lg transition-all duration-150",
                      isAgentsActive ? "text-[#cce4ff]" : "text-[#3e6080] hover:text-[#9dc4e8]"
                    )}
                    style={isAgentsActive ? {
                      background: "rgba(30, 65, 120, 0.4)",
                      boxShadow: "inset 0 1px 0 rgba(150,200,255,0.08)",
                    } : undefined}
                  >
                    <Bot className="h-[15px] w-[15px] stroke-[1.5]" />
                  </span>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={12} className="text-[12px] bg-[#0d1628] border-[#1b2d47] text-[#9dc4e8]">
                Agents
              </TooltipContent>
            </Tooltip>
          </>
        )}

        {isAdmin && (
          <>
            <div className="my-2.5 mx-1 h-px" style={{ background: "rgba(40, 80, 130, 0.3)" }} />
            <Tooltip>
              <TooltipTrigger asChild>
                <Link href="/admin/users" className="block">
                  <span
                    className={cn(
                      "flex h-8 w-8 mx-auto items-center justify-center rounded-lg transition-all duration-150",
                      isSettingsActive ? "text-[#cce4ff]" : "text-[#3e6080] hover:text-[#9dc4e8]"
                    )}
                    style={isSettingsActive ? {
                      background: "rgba(30, 65, 120, 0.4)",
                      boxShadow: "inset 0 1px 0 rgba(150,200,255,0.08)",
                    } : undefined}
                  >
                    <Shield className="h-[15px] w-[15px] stroke-[1.6]" />
                  </span>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={12} className="text-[12px] bg-[#0d1628] border-[#1b2d47] text-[#9dc4e8]">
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
      {/* ── Mobile drawer ─────────────────────────────────────────────────────── */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className="w-[220px] p-0 flex flex-col border-r"
          style={{ background: "#0d1628", borderColor: "#1b2d47" }}
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div
            className="flex h-11 items-center px-4 shrink-0 border-b"
            style={{ borderColor: "#1b2d47" }}
          >
            <span className="text-[13px] font-[500] tracking-[-0.02em]" style={{ color: "#5a84b0" }}>
              MagnetOS
            </span>
          </div>
          <ScrollArea className="flex-1 pt-1">
            <NavContent onNavigate={() => setMobileOpen(false)} />
          </ScrollArea>
        </SheetContent>
      </Sheet>

      {/* ── Desktop sidebar ───────────────────────────────────────────────────── */}
      <TooltipProvider delayDuration={0}>
        <div
          className={cn(
            "hidden border-r md:flex md:flex-col shrink-0 overflow-hidden",
            "transition-[width] duration-200 ease-in-out",
            collapsed ? "md:w-[52px]" : "md:w-[210px]"
          )}
          style={{ background: "#0d1628", borderColor: "#1b2d47" }}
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
                  className="h-7 w-7 rounded-lg transition-all duration-150 hover:bg-transparent"
                  style={{ color: "#243d5c" }}
                  onMouseEnter={(e) => (e.currentTarget.style.color = "#4a7099")}
                  onMouseLeave={(e) => (e.currentTarget.style.color = "#243d5c")}
                >
                  {collapsed
                    ? <PanelLeft className="h-3.5 w-3.5 stroke-[1.5]" />
                    : <PanelLeftClose className="h-3.5 w-3.5 stroke-[1.5]" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent
                side="right"
                sideOffset={12}
                className="text-[12px] bg-[#0d1628] border-[#1b2d47] text-[#9dc4e8]"
              >
                {collapsed ? "Expand" : "Collapse"}
              </TooltipContent>
            </Tooltip>
          </div>

          {/* Nav */}
          <ScrollArea className="flex-1">
            {collapsed ? <CollapsedNav /> : <NavContent />}
          </ScrollArea>
        </div>
      </TooltipProvider>
    </>
  );
}
