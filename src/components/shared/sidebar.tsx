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
  Dot,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from "@/components/ui/sheet";

const STORAGE_KEY = "sidebar-collapsed";

interface SidebarProps {
  projects?: { id: string; name: string; chatUnread?: number }[];
  userRole?: string;
}

export function Sidebar({ projects = [], userRole }: SidebarProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Restore collapsed state from sessionStorage on mount
  useEffect(() => {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (stored === "true") setCollapsed(true);
    setMounted(true);
  }, []);

  // Listen for hamburger toggle event from Navbar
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

  const navItems = [
    { title: "Dashboard", href: "/dashboard", icon: Home },
    { title: "My Tasks", href: "/my-tasks", icon: CheckSquare },
    { title: "Projects", href: "/projects", icon: FolderKanban },
    ...(userRole === "ADMIN" || userRole === "MANAGER"
      ? [{ title: "Templates", href: "/templates", icon: LayoutTemplate }]
      : []),
    ...(process.env.NEXT_PUBLIC_AGENTS_ENABLED === "true" &&
    (userRole === "ADMIN" || userRole === "MANAGER")
      ? [{ title: "Agents", href: "/agents", icon: Bot }]
      : []),
  ];

  // Avoid layout flash while reading sessionStorage
  if (!mounted) {
    return <div className="hidden md:block md:w-64 border-r" />;
  }

  return (
    <>
      {/* Mobile slide-in drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-[240px] p-0 flex flex-col">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex h-14 items-center px-4 border-b shrink-0">
            <span className="text-sm font-semibold tracking-tight">MagnetOS</span>
          </div>
          <ScrollArea className="flex-1">
            <nav className="space-y-0.5 px-2 py-2">
              <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/60">
                Menu
              </p>
              {navItems.map((item) => {
                const isActive = pathname === item.href;
                return (
                  <Link key={item.href} href={item.href} onClick={() => setMobileOpen(false)}>
                    <span
                      className={cn(
                        "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors",
                        isActive
                          ? "bg-primary/10 text-primary"
                          : "text-foreground/70 hover:bg-accent/60 hover:text-foreground"
                      )}
                    >
                      <item.icon className="h-4 w-4 shrink-0" />
                      {item.title}
                    </span>
                  </Link>
                );
              })}
            </nav>
            {projects.length > 0 && (
              <>
                <div className="mx-4 my-1 h-px bg-border/50" />
                <div className="px-2 py-2">
                  <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/60">
                    Recent Projects
                  </p>
                  <div className="space-y-0.5">
                    {projects.map((project) => {
                      const isActive = pathname === `/projects/${project.id}`;
                      return (
                        <Link
                          key={project.id}
                          href={`/projects/${project.id}`}
                          onClick={() => setMobileOpen(false)}
                        >
                          <span
                            className={cn(
                              "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors",
                              isActive
                                ? "bg-primary/10 text-primary"
                                : "text-foreground/70 hover:bg-accent/60 hover:text-foreground"
                            )}
                          >
                            <span
                              className={cn(
                                "h-1.5 w-1.5 rounded-full shrink-0",
                                isActive ? "bg-primary" : "bg-foreground/30"
                              )}
                            />
                            <span className="truncate flex-1">{project.name}</span>
                            {(project.chatUnread ?? 0) > 0 && (
                              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold px-1">
                                {(project.chatUnread ?? 0) > 9 ? "9+" : project.chatUnread}
                              </span>
                            )}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </ScrollArea>
        </SheetContent>
      </Sheet>

      {/* Desktop sidebar */}
      <TooltipProvider delayDuration={0}>
      <div
        className={cn(
          "hidden border-r bg-gradient-to-b from-sidebar/50 to-sidebar md:flex md:flex-col overflow-hidden transition-all duration-300 ease-in-out",
          collapsed ? "md:w-16" : "md:w-56"
        )}
      >
        {/* Toggle button */}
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
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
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

        <ScrollArea className="flex-1">
          {/* Main navigation */}
          <nav className={cn("space-y-0.5 py-2", collapsed ? "px-2" : "px-2")}>
            {!collapsed && (
              <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/60">
                Menu
              </p>
            )}
            {navItems.map((item) => {
              const isActive = pathname === item.href;

              if (collapsed) {
                return (
                  <Tooltip key={item.href}>
                    <TooltipTrigger asChild>
                      <Link href={item.href}>
                        <span
                          className={cn(
                            "flex h-9 w-full items-center justify-center rounded-md transition-all duration-200",
                            isActive
                              ? "bg-primary/10 text-primary shadow-sm"
                              : "text-foreground/50 dark:text-foreground/65 hover:bg-accent/60 hover:text-foreground"
                          )}
                        >
                          <item.icon className="h-4 w-4" />
                        </span>
                      </Link>
                    </TooltipTrigger>
                    <TooltipContent side="right" sideOffset={8}>
                      {item.title}
                    </TooltipContent>
                  </Tooltip>
                );
              }

              return (
                <Link key={item.href} href={item.href}>
                  <span
                    className={cn(
                      "group flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-all duration-200",
                      isActive
                        ? "bg-primary/10 text-primary shadow-sm"
                        : "text-foreground/70 dark:text-foreground/80 hover:bg-accent/60 hover:text-foreground"
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.title}</span>
                  </span>
                </Link>
              );
            })}
          </nav>

          {/* Divider */}
          {projects.length > 0 && (
            <div className={cn("my-1", collapsed ? "px-3" : "px-4")}>
              <div className="h-px bg-border/50" />
            </div>
          )}

          {/* Project links */}
          {projects.length > 0 && (
            <div className={cn("py-2", collapsed ? "px-2" : "px-2")}>
              {!collapsed && (
                <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/60">
                  Recent Projects
                </p>
              )}
              <div className="space-y-0.5">
                {projects.map((project) => {
                  const isActive = pathname === `/projects/${project.id}`;

                  if (collapsed) {
                    return (
                      <Tooltip key={project.id}>
                        <TooltipTrigger asChild>
                          <Link href={`/projects/${project.id}`}>
                            <span
                              className={cn(
                                "relative flex h-9 w-full items-center justify-center rounded-md transition-all duration-200",
                                isActive
                                  ? "bg-primary/10 text-primary shadow-sm"
                                  : "text-foreground/50 dark:text-foreground/65 hover:bg-accent/60 hover:text-foreground"
                              )}
                            >
                              <Dot className="h-5 w-5" />
                              {(project.chatUnread ?? 0) > 0 && (
                                <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-destructive" />
                              )}
                            </span>
                          </Link>
                        </TooltipTrigger>
                        <TooltipContent side="right" sideOffset={8}>
                          {project.name}
                          {(project.chatUnread ?? 0) > 0 && ` (${project.chatUnread} unread)`}
                        </TooltipContent>
                      </Tooltip>
                    );
                  }

                  return (
                    <Link key={project.id} href={`/projects/${project.id}`}>
                      <span
                        className={cn(
                          "group flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-all duration-200",
                          isActive
                            ? "bg-primary/10 text-primary shadow-sm"
                            : "text-foreground/70 dark:text-foreground/80 hover:bg-accent/60 hover:text-foreground"
                        )}
                      >
                        <span
                          className={cn(
                            "h-1.5 w-1.5 rounded-full shrink-0",
                            isActive ? "bg-primary" : "bg-foreground/30"
                          )}
                        />
                        <span className="truncate flex-1">{project.name}</span>
                        {(project.chatUnread ?? 0) > 0 && (
                          <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold px-1">
                            {(project.chatUnread ?? 0) > 9 ? "9+" : project.chatUnread}
                          </span>
                        )}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </ScrollArea>
      </div>
      </TooltipProvider>
    </>
  );
}
