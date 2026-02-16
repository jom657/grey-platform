"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { Users, Settings, Shield, LayoutDashboard, Building2, Key, BookOpen } from "lucide-react";

const adminNavItems = [
  {
    title: "Users",
    href: "/admin/users",
    icon: Users,
    description: "Manage user accounts",
  },
  {
    title: "Departments",
    href: "/admin/departments",
    icon: Building2,
    description: "Manage departments",
  },
  {
    title: "Settings",
    href: "/admin/settings",
    icon: Settings,
    description: "System settings",
  },
  {
    title: "API Keys",
    href: "/admin/api-keys",
    icon: Key,
    description: "Manage API keys",
  },
  {
    title: "API Docs",
    href: "/admin/api-docs",
    icon: BookOpen,
    description: "API documentation",
  },
];

export function AdminSidebar() {
  const pathname = usePathname();

  return (
    <aside className="w-64 border-r bg-muted/30 p-4">
      <div className="mb-6">
        <div className="flex items-center gap-2 px-2">
          <Shield className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-semibold">Admin Panel</h2>
        </div>
        <p className="text-xs text-muted-foreground px-2 mt-1">
          Manage your application
        </p>
      </div>

      <nav className="space-y-1">
        <Link
          href="/dashboard"
          className={cn(
            "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
            "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
        >
          <LayoutDashboard className="h-4 w-4" />
          Back to Dashboard
        </Link>

        <div className="pt-4 pb-2">
          <p className="px-3 text-xs font-medium text-muted-foreground uppercase tracking-wider">
            Management
          </p>
        </div>

        {adminNavItems.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                isActive
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <item.icon className="h-4 w-4" />
              {item.title}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
