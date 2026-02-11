"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { FolderKanban, Home, Plus, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";

interface SidebarProps {
  projects?: { id: string; name: string }[];
}

export function Sidebar({ projects = [] }: SidebarProps) {
  const pathname = usePathname();

  const navItems = [
    {
      title: "Dashboard",
      href: "/dashboard",
      icon: Home,
    },
    {
      title: "Projects",
      href: "/projects",
      icon: FolderKanban,
    },
  ];

  return (
    <div className="hidden border-r bg-muted/10 md:block md:w-64">
      <ScrollArea className="h-full py-4">
        <div className="px-3 py-2">
          <div className="space-y-1">
            {navItems.map((item) => (
              <Link key={item.href} href={item.href}>
                <span
                  className={cn(
                    "group flex items-center rounded-md px-3 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground",
                    pathname === item.href
                      ? "bg-accent text-accent-foreground"
                      : "transparent"
                  )}
                >
                  <item.icon className="mr-2 h-4 w-4" />
                  {item.title}
                </span>
              </Link>
            ))}
          </div>
        </div>

        {projects.length > 0 && (
          <div className="px-3 py-2">
            <h2 className="mb-2 px-3 text-xs font-semibold uppercase tracking-tight text-muted-foreground">
              Your Projects
            </h2>
            <div className="space-y-1">
              {projects.map((project) => (
                <Link key={project.id} href={`/projects/${project.id}`}>
                  <span
                    className={cn(
                      "group flex items-center rounded-md px-3 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground",
                      pathname === `/projects/${project.id}`
                        ? "bg-accent text-accent-foreground"
                        : "transparent"
                    )}
                  >
                    <FolderKanban className="mr-2 h-4 w-4" />
                    <span className="truncate">{project.name}</span>
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
