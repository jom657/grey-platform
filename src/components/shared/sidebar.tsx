"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import {
  CheckSquare,
  FolderKanban,
  Home,
  LayoutTemplate,
  PanelLeftClose,
  PanelLeft,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const STORAGE_KEY = "sidebar-collapsed";

interface SidebarProps {
  projects?: { id: string; name: string }[];
  userRole?: string;
}

export function Sidebar({ projects = [], userRole }: SidebarProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mounted, setMounted] = useState(false);

  // Restore collapsed state from sessionStorage on mount
  useEffect(() => {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (stored === "true") setCollapsed(true);
    setMounted(true);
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
  ];

  // Avoid layout flash while reading sessionStorage
  if (!mounted) {
    return <div className="hidden md:block md:w-64 border-r" />;
  }

  return (
    <TooltipProvider delayDuration={0}>
      <div
        className={cn(
          "hidden border-r bg-gradient-to-b from-sidebar/50 to-sidebar md:flex md:flex-col transition-all duration-300 ease-in-out",
          collapsed ? "md:w-16" : "md:w-64"
        )}
      >
        {/* Toggle button */}
        <div
          className={cn(
            "flex h-10 items-center border-b px-2",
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

        <ScrollArea className="flex-1 py-3">
          {/* Main navigation */}
          <div className={cn("space-y-1", collapsed ? "px-2" : "px-3")}>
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
                              ? "bg-primary/10 text-primary"
                              : "text-muted-foreground hover:bg-accent/80 hover:text-accent-foreground"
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
                      "group flex items-center rounded-md px-3 py-2 text-sm font-medium transition-all duration-200 hover:bg-accent/80 hover:text-accent-foreground hover:translate-x-1",
                      isActive
                        ? "bg-gradient-to-r from-primary/10 to-transparent border-l-4 border-l-primary text-primary font-semibold"
                        : "transparent border-l-4 border-l-transparent"
                    )}
                  >
                    <item.icon className="mr-2 h-4 w-4 shrink-0" />
                    <span className="truncate">{item.title}</span>
                  </span>
                </Link>
              );
            })}
          </div>

          {/* Project links */}
          {projects.length > 0 && (
            <div className={cn("mt-4", collapsed ? "px-2" : "px-3 py-2")}>
              {!collapsed && (
                <h2 className="mb-2 px-3 text-xs font-semibold uppercase tracking-tight text-muted-foreground">
                  Recent Projects
                </h2>
              )}
              {collapsed && (
                <div className="mb-2 flex justify-center">
                  <div className="h-px w-8 bg-border" />
                </div>
              )}
              <div className="space-y-1">
                {projects.map((project) => {
                  const isActive = pathname === `/projects/${project.id}`;

                  if (collapsed) {
                    return (
                      <Tooltip key={project.id}>
                        <TooltipTrigger asChild>
                          <Link href={`/projects/${project.id}`}>
                            <span
                              className={cn(
                                "flex h-9 w-full items-center justify-center rounded-md transition-all duration-200",
                                isActive
                                  ? "bg-accent/10 text-accent"
                                  : "text-muted-foreground hover:bg-accent/80 hover:text-accent-foreground"
                              )}
                            >
                              <FolderKanban className="h-4 w-4" />
                            </span>
                          </Link>
                        </TooltipTrigger>
                        <TooltipContent side="right" sideOffset={8}>
                          {project.name}
                        </TooltipContent>
                      </Tooltip>
                    );
                  }

                  return (
                    <Link key={project.id} href={`/projects/${project.id}`}>
                      <span
                        className={cn(
                          "group flex items-center rounded-md px-3 py-2 text-sm font-medium transition-all duration-200 hover:bg-accent/80 hover:text-accent-foreground hover:translate-x-1",
                          isActive
                            ? "bg-gradient-to-r from-accent/10 to-transparent border-l-4 border-l-accent text-accent font-semibold"
                            : "transparent border-l-4 border-l-transparent"
                        )}
                      >
                        <FolderKanban className="mr-2 h-4 w-4 shrink-0" />
                        <span className="truncate">{project.name}</span>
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
  );
}
