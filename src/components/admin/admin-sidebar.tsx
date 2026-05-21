"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { Users, Settings, Shield, LayoutDashboard, Building2, Key, BookOpen, Menu, MessageSquareMore, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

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
    title: "WhatsApp",
    href: "/admin/whatsapp",
    icon: MessageSquareMore,
    description: "WhatsApp integration",
  },
  {
    title: "GHL Integration",
    href: "/admin/integrations/crm",
    icon: Plug,
    description: "HighLevel sub-accounts",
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

function NavLinks({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  return (
    <nav className="space-y-1">
      <Link
        href="/dashboard"
        onClick={onNavigate}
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
            onClick={onNavigate}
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
  );
}

export function AdminSidebar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <>
      {/* Mobile top bar */}
      <div className="md:hidden flex items-center gap-3 px-4 py-3 border-b bg-muted/30 sticky top-0 z-10">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={() => setMobileOpen(true)}
          aria-label="Open admin menu"
        >
          <Menu className="h-5 w-5" />
        </Button>
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold">Admin Panel</span>
        </div>
      </div>

      {/* Mobile Sheet drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-[240px] p-4 flex flex-col">
          <SheetTitle className="sr-only">Admin Navigation</SheetTitle>
          <div className="mb-6">
            <div className="flex items-center gap-2">
              <Shield className="h-5 w-5 text-primary" />
              <h2 className="text-lg font-semibold">Admin Panel</h2>
            </div>
            <p className="text-xs text-muted-foreground mt-1">Manage your application</p>
          </div>
          <NavLinks pathname={pathname} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      {/* Desktop sidebar */}
      <aside className="hidden md:block w-64 border-r bg-muted/30 p-4 shrink-0">
        <div className="mb-6">
          <div className="flex items-center gap-2 px-2">
            <Shield className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-semibold">Admin Panel</h2>
          </div>
          <p className="text-xs text-muted-foreground px-2 mt-1">
            Manage your application
          </p>
        </div>
        <NavLinks pathname={pathname} />
      </aside>
    </>
  );
}
