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

// ─── Nav item row ──────────────────────────────────────────────────────────────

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
                "flex h-8 w-8 mx-auto items-center justify-center rounded-[7px] transition-all duration-150",
                isActive
                  ? "bg-white/[0.1] text-white/90"
                  : "text-white/40 hover:bg-white/[0.06] hover:text-white/75"
              )}
            >
              <Icon className="h-[15px] w-[15px] stroke-[1.5]" />
            </span>
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={12} className="text-[12px]">
          {title}
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Link href={href} onClick={onClick} className="block">
      <span
        className={cn(
          "flex items-center gap-[10px] rounded-[8px] py-[6.5px] text-[13.5px] transition-all duration-150",
          depth === 0 ? "px-[10px]" : "pl-[34px] pr-[10px]",
          isActive
            ? "bg-white/[0.08] text-white/92 font-[470]"
            : "text-white/52 hover:bg-white/[0.04] hover:text-white/80 font-[430]"
        )}
      >
        <Icon
          className={cn(
            "shrink-0 stroke-[1.5]",
            depth === 0 ? "h-[15px] w-[15px]" : "h-[13px] w-[13px]"
          )}
        />
        <span className="truncate leading-[1.1] tracking-[-0.01em]">{title}</span>
      </span>
    </Link>
  );
}

// ─── Section label (matches "Tools" style in reference — normal case, muted) ──

function SectionLabel({ children, topSpacing = true }: { children: React.ReactNode; topSpacing?: boolean }) {
  return (
    <p
      className={cn(
        "px-[10px] pb-[3px] text-[11px] font-[450] tracking-[0.01em] text-white/28 select-none",
        topSpacing ? "pt-[18px]" : "pt-[6px]"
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
  const [settingsOpen, setSettingsOpen] = useState(false); // collapsed by default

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
      <div className="hidden md:block md:w-[52px] shrink-0 border-r border-white/[0.05] bg-[#16171b]" />
    );
  }

  // ─── Expanded nav ────────────────────────────────────────────────────────────

  function NavContent({ onNavigate }: { onNavigate?: () => void }) {
    return (
      <div className="px-2">
        {/* ── Project Management ── */}
        <SectionLabel topSpacing={false}>Project Management</SectionLabel>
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
              <button
                onClick={() => setAgentsOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center gap-[10px] rounded-[8px] px-[10px] py-[6.5px] text-[13.5px] transition-all duration-150 font-[430]",
                  isAgentsActive
                    ? "bg-white/[0.08] text-white/92"
                    : "text-white/52 hover:bg-white/[0.04] hover:text-white/80"
                )}
              >
                <Bot className="h-[15px] w-[15px] shrink-0 stroke-[1.5]" />
                <span className="flex-1 text-left leading-[1.1] tracking-[-0.01em]">
                  Agents
                </span>
                <ChevronRight
                  className={cn(
                    "h-[13px] w-[13px] shrink-0 text-white/22 transition-transform duration-200 stroke-[1.5]",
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

        {/* ── Settings (divider + shield mother tab, collapsed by default) ── */}
        {isAdmin && (
          <>
            {/* Thin divider — only separator in the sidebar */}
            <div className="my-4 h-px bg-white/[0.06] mx-1" />

            <div className="space-y-[1px]">
              <button
                onClick={() => setSettingsOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center gap-[10px] rounded-[8px] px-[10px] py-[6.5px] transition-all duration-150",
                  isSettingsActive
                    ? "text-white/70"
                    : "text-white/28 hover:text-white/52"
                )}
              >
                <Shield className="h-[14px] w-[14px] shrink-0 stroke-[1.6]" />
                <span className="flex-1 text-left text-[11px] font-[450] tracking-[0.01em] leading-[1.1]">
                  Settings
                </span>
                <ChevronRight
                  className={cn(
                    "h-[12px] w-[12px] shrink-0 text-white/18 transition-transform duration-200 stroke-[1.5]",
                    settingsOpen && "rotate-90"
                  )}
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

  // ─── Collapsed icon strip ────────────────────────────────────────────────────

  function CollapsedNav() {
    return (
      <div className="px-1.5 space-y-[2px]">
        {/* PM icons */}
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

        {/* AI group icon */}
        {isAdminOrManager && agentsEnabled && (
          <>
            <div className="my-2 mx-1 h-px bg-white/[0.06]" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Link href="/agents" className="block">
                  <span
                    className={cn(
                      "flex h-8 w-8 mx-auto items-center justify-center rounded-[7px] transition-all duration-150",
                      isAgentsActive
                        ? "bg-white/[0.1] text-white/90"
                        : "text-white/40 hover:bg-white/[0.06] hover:text-white/75"
                    )}
                  >
                    <Bot className="h-[15px] w-[15px] stroke-[1.5]" />
                  </span>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={12} className="text-[12px]">
                Agents
              </TooltipContent>
            </Tooltip>
          </>
        )}

        {/* Settings group icon */}
        {isAdmin && (
          <>
            <div className="my-2 mx-1 h-px bg-white/[0.06]" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Link href="/admin/users" className="block">
                  <span
                    className={cn(
                      "flex h-8 w-8 mx-auto items-center justify-center rounded-[7px] transition-all duration-150",
                      isSettingsActive
                        ? "bg-white/[0.1] text-white/90"
                        : "text-white/40 hover:bg-white/[0.06] hover:text-white/75"
                    )}
                  >
                    <Shield className="h-[15px] w-[15px] stroke-[1.6]" />
                  </span>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={12} className="text-[12px]">
                Settings
              </TooltipContent>
            </Tooltip>
          </>
        )}
      </div>
    );
  }

  const sidebarBg = "bg-[#16171b]";
  const sidebarBorder = "border-white/[0.055]";

  return (
    <>
      {/* ── Mobile drawer ─────────────────────────────────────────────────────── */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className={cn(
            "w-[220px] p-0 flex flex-col border-r",
            sidebarBg,
            sidebarBorder
          )}
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div
            className={cn(
              "flex h-11 items-center px-4 shrink-0 border-b",
              sidebarBorder
            )}
          >
            <span className="text-[13px] font-[520] tracking-[-0.02em] text-white/80">
              MagnetOS
            </span>
          </div>
          <ScrollArea className="flex-1 pt-2 pb-6">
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
            sidebarBg,
            sidebarBorder,
            collapsed ? "md:w-[52px]" : "md:w-[208px]"
          )}
        >
          {/* Toggle row */}
          <div
            className={cn(
              "flex h-10 shrink-0 items-center",
              collapsed ? "justify-center px-1.5" : "justify-end px-2"
            )}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={toggle}
                  className={cn(
                    "h-7 w-7 rounded-[7px] transition-all duration-150",
                    "text-white/22 hover:bg-white/[0.06] hover:text-white/60"
                  )}
                >
                  {collapsed
                    ? <PanelLeft className="h-3.5 w-3.5 stroke-[1.5]" />
                    : <PanelLeftClose className="h-3.5 w-3.5 stroke-[1.5]" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={12} className="text-[12px]">
                {collapsed ? "Expand" : "Collapse"}
              </TooltipContent>
            </Tooltip>
          </div>

          {/* Nav */}
          <ScrollArea className="flex-1 pb-4">
            {collapsed
              ? <CollapsedNav />
              : <NavContent />}
          </ScrollArea>
        </div>
      </TooltipProvider>
    </>
  );
}
