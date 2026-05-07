# Sidebar Redesign — Unified Grouped Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Consolidate all navigation into one sidebar with three grouped sections (Project Management, AI, Settings), removing the separate AdminSidebar and AgentsNav.

**Architecture:** Rewrite `sidebar.tsx` with role-gated sections and collapsible AI/Settings groups. Simplify `admin/layout.tsx` and `agents/layout.tsx` to remove their own nav components. Clean up unused project-fetching from the dashboard layout.

**Tech Stack:** Next.js App Router, React 19, TypeScript, Tailwind CSS 4, shadcn/ui (Tooltip, Sheet, ScrollArea), lucide-react

**Spec:** `docs/superpowers/specs/2026-04-30-sidebar-redesign.md`

---

## File Map

| Action | File | Responsibility |
|---|---|---|
| Rewrite | `src/components/shared/sidebar.tsx` | Unified sidebar with PM / AI / Settings groups |
| Simplify | `src/app/(dashboard)/admin/layout.tsx` | Remove AdminSidebar, render children directly |
| Simplify | `src/app/(dashboard)/agents/layout.tsx` | Remove AgentsNav from JSX |
| Simplify | `src/app/(dashboard)/layout.tsx` | Remove project-fetching queries (Recent Projects removed) |

---

## Task 1: Rewrite `sidebar.tsx`

**Files:**
- Modify: `src/components/shared/sidebar.tsx`

- [ ] **Step 1: Replace the entire file with the new implementation**

```tsx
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
  const activeClass = "bg-primary/10 text-primary shadow-sm";
  const inactiveClass =
    "text-foreground/70 dark:text-foreground/80 hover:bg-accent/60 hover:text-foreground";

  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Link href={href} onClick={onClick}>
            <span
              className={cn(
                "flex h-9 w-full items-center justify-center rounded-md transition-all duration-200",
                isActive ? activeClass : inactiveClass
              )}
            >
              <Icon className="h-4 w-4" />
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
          "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-all duration-200",
          indent && "pl-7",
          isActive ? activeClass : inactiveClass
        )}
      >
        <Icon className="h-4 w-4 shrink-0" />
        <span className="truncate">{title}</span>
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

  // ─── Shared section fragments ────────────────────────────────────────────

  const pmSection = (onNavigate?: () => void) => (
    <div className="px-2 py-2">
      <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/60">
        Project Management
      </p>
      <div className="space-y-0.5">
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
    </div>
  );

  const agentsExpandedSection = (onNavigate?: () => void) => (
    <div className="px-2 py-2">
      <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/60">
        AI
      </p>
      <button
        onClick={() => setAgentsOpen((o) => !o)}
        className={cn(
          "w-full flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-all duration-200",
          isAgentsActive
            ? "text-primary"
            : "text-foreground/70 dark:text-foreground/80 hover:bg-accent/60 hover:text-foreground"
        )}
      >
        <Bot className="h-4 w-4 shrink-0" />
        <span className="flex-1 text-left truncate">Agents</span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 transition-transform duration-200",
            agentsOpen ? "rotate-0" : "-rotate-90"
          )}
        />
      </button>
      {agentsOpen && (
        <div className="mt-0.5 space-y-0.5">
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
    </div>
  );

  const settingsExpandedSection = (onNavigate?: () => void) => (
    <div className="px-2 py-2">
      <button
        onClick={() => setSettingsOpen((o) => !o)}
        className="w-full mb-1 px-2 flex items-center justify-between text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/60 hover:text-muted-foreground transition-colors"
      >
        <span>Settings</span>
        <ChevronDown
          className={cn(
            "h-3 w-3 transition-transform duration-200",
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

  const divider = <div className="my-2 px-4"><div className="h-px bg-border/50" /></div>;

  // ─── Mobile nav (never collapsed) ────────────────────────────────────────

  const mobileNav = (
    <ScrollArea className="flex-1">
      {pmSection(() => setMobileOpen(false))}
      {isAdminOrManager && agentsEnabled && (
        <>{divider}{agentsExpandedSection(() => setMobileOpen(false))}</>
      )}
      {isAdmin && (
        <>{divider}{settingsExpandedSection(() => setMobileOpen(false))}</>
      )}
    </ScrollArea>
  );

  // ─── Desktop nav (respects collapsed state) ───────────────────────────────

  const desktopNav = (
    <ScrollArea className="flex-1">
      {/* PROJECT MANAGEMENT */}
      {collapsed ? (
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
        </div>
      ) : (
        pmSection()
      )}

      {/* AI */}
      {isAdminOrManager && agentsEnabled && (
        <>
          {divider}
          {collapsed ? (
            <div className="px-2 py-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link href="/agents">
                    <span
                      className={cn(
                        "flex h-9 w-full items-center justify-center rounded-md transition-all duration-200",
                        isAgentsActive
                          ? "bg-primary/10 text-primary shadow-sm"
                          : "text-foreground/50 dark:text-foreground/65 hover:bg-accent/60 hover:text-foreground"
                      )}
                    >
                      <Bot className="h-4 w-4" />
                    </span>
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  Agents
                </TooltipContent>
              </Tooltip>
            </div>
          ) : (
            agentsExpandedSection()
          )}
        </>
      )}

      {/* SETTINGS */}
      {isAdmin && (
        <>
          {divider}
          {collapsed ? (
            <div className="px-2 py-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link href="/admin/users">
                    <span
                      className={cn(
                        "flex h-9 w-full items-center justify-center rounded-md transition-all duration-200",
                        isSettingsActive
                          ? "bg-primary/10 text-primary shadow-sm"
                          : "text-foreground/50 dark:text-foreground/65 hover:bg-accent/60 hover:text-foreground"
                      )}
                    >
                      <Settings className="h-4 w-4" />
                    </span>
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  Settings
                </TooltipContent>
              </Tooltip>
            </div>
          ) : (
            settingsExpandedSection()
          )}
        </>
      )}
    </ScrollArea>
  );

  return (
    <>
      {/* Mobile drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-[240px] p-0 flex flex-col">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex h-14 items-center px-4 border-b shrink-0">
            <span className="text-sm font-semibold tracking-tight">MagnetOS</span>
          </div>
          {mobileNav}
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
          {desktopNav}
        </div>
      </TooltipProvider>
    </>
  );
}
```

- [ ] **Step 2: Verify TypeScript compiles cleanly**

```bash
npm run build 2>&1 | grep -E "error|Error" | head -20
```

Expected: no TypeScript errors in `sidebar.tsx`.

---

## Task 2: Simplify `admin/layout.tsx`

**Files:**
- Modify: `src/app/(dashboard)/admin/layout.tsx`

- [ ] **Step 1: Replace the file — remove AdminSidebar, render children directly**

```tsx
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session?.user) {
    redirect("/login");
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN") {
    redirect("/dashboard");
  }

  return <>{children}</>;
}
```

- [ ] **Step 2: Verify the admin pages still render (no build error)**

```bash
npm run build 2>&1 | grep -E "error|Error" | head -20
```

Expected: no errors referencing `admin/layout.tsx`.

---

## Task 3: Simplify `agents/layout.tsx`

**Files:**
- Modify: `src/app/(dashboard)/agents/layout.tsx`

- [ ] **Step 1: Remove `AgentsNav` from the layout JSX**

```tsx
import { auth } from '@/lib/auth'
import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'

export default async function AgentsLayout({
  children,
}: {
  children: React.ReactNode
}) {
  if (process.env.AGENTS_MODULE_ENABLED !== 'true') {
    redirect('/dashboard')
  }

  const session = await auth()
  if (!session?.user) redirect('/login')

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') {
    redirect('/dashboard')
  }

  return <div className="flex flex-col h-full">{children}</div>
}
```

- [ ] **Step 2: Verify build**

```bash
npm run build 2>&1 | grep -E "error|Error" | head -20
```

Expected: no errors referencing `agents/layout.tsx`.

---

## Task 4: Clean up `dashboard/layout.tsx` — remove unused project fetching

**Files:**
- Modify: `src/app/(dashboard)/layout.tsx`

The Recent Projects section was removed from the sidebar. The dashboard layout currently fetches projects + unread counts and passes them as a `projects` prop — this query is now dead weight.

- [ ] **Step 1: Replace the layout with a slimmed-down version**

```tsx
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { Navbar } from "@/components/shared/navbar";
import { Sidebar } from "@/components/shared/sidebar";
import { NotificationInitializer } from "@/components/notifications/notification-initializer";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session?.user) {
    redirect("/login");
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <NotificationInitializer />
      <Navbar />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar userRole={currentUser?.role} />
        <main className="flex-1 overflow-auto">{children}</main>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Verify build succeeds**

```bash
npm run build 2>&1 | grep -E "error|Error" | head -20
```

Expected: clean build, no TypeScript errors.

---

## Task 5: Manual verification + commit

- [ ] **Step 1: Start dev server**

```bash
npm run dev
```

- [ ] **Step 2: Verify sidebar as ADMIN user**

Visit each route and confirm:
- `http://localhost:3000/dashboard` → PM group visible, AI group visible (if `NEXT_PUBLIC_AGENTS_ENABLED=true`), Settings group visible
- `http://localhost:3000/agents` → AI section auto-expanded, Clients item active
- `http://localhost:3000/agents/skills` → Skills item active
- `http://localhost:3000/admin/users` → Settings section auto-expanded, Users item active
- `http://localhost:3000/admin/settings` → System item active

- [ ] **Step 3: Verify collapsed mode**

Click the collapse toggle (PanelLeftClose icon). Confirm:
- PM items show as individual icons with tooltips
- AI group shows single Bot icon → hovering shows "Agents" tooltip → clicking navigates to `/agents`
- Settings group shows single Settings icon → hovering shows "Settings" tooltip → clicking navigates to `/admin/users`
- Active states highlight correctly on all group icons

- [ ] **Step 4: Verify collapsible sections**

In expanded mode:
- Click "Agents" row → sub-items collapse, chevron rotates
- Click again → sub-items expand
- Click "Settings" label → items collapse, chevron rotates
- Navigate to `/agents` → AI section auto-expands

- [ ] **Step 5: Verify mobile drawer**

Resize browser to <768px. Open hamburger menu. Confirm:
- All three groups render
- Agents collapsible works
- Settings collapsible works
- Tapping a link closes the drawer

- [ ] **Step 6: Verify admin pages render without AdminSidebar**

Visit `http://localhost:3000/admin/users` — page should render with main sidebar only (no duplicate left nav).

- [ ] **Step 7: Verify agents pages render without AgentsNav**

Visit `http://localhost:3000/agents` — page should render with main sidebar only (no top tab bar).

- [ ] **Step 8: Commit**

```bash
git add src/components/shared/sidebar.tsx \
        src/app/(dashboard)/admin/layout.tsx \
        src/app/(dashboard)/agents/layout.tsx \
        src/app/(dashboard)/layout.tsx
git commit -m "feat: unified grouped sidebar — PM / AI / Settings sections"
```
