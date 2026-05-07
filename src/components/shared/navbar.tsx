"use client";

import Link from "next/link";
import { useSession, signOut } from "next-auth/react";
import { useEffect, useState } from "react";
import { KanbanSquare, LogOut, Menu, Shield, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { UserAvatar } from "./user-avatar";
import { BrandLogo } from "./brand-logo";
import { useTheme } from "next-themes";
import { NotificationCenter } from "@/components/notifications/notification-center";
import { NotificationSettings } from "@/components/notifications/notification-settings";
import { ChatNotificationCenter } from "@/components/chat/chat-notification-center";
import { isAdmin } from "@/actions/users";
import { Skeleton } from "@/components/ui/skeleton";

export function Navbar() {
  const { data: session, status } = useSession();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isUserAdmin, setIsUserAdmin] = useState(false);
  const { resolvedTheme } = useTheme();
  // Kept separate from session so we can update it without waiting for JWT rotation
  const [navImage, setNavImage] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (session?.user) {
      isAdmin().then(setIsUserAdmin);
      // Fetch the true current image from DB (session.user.image may be stale after upload)
      fetch("/api/user/me")
        .then((r) => r.ok ? r.json() : null)
        .then((data) => { if (data) setNavImage(data.image ?? null); });
    }
  }, [session?.user?.id]);

  useEffect(() => {
    // Listen for avatar uploads dispatched by the profile page
    function onAvatarUpdated(e: Event) {
      const url = (e as CustomEvent<{ imageUrl: string }>).detail.imageUrl;
      setNavImage(url);
    }
    window.addEventListener("avatar-updated", onAvatarUpdated);
    return () => window.removeEventListener("avatar-updated", onAvatarUpdated);
  }, []);

  return (
    <header className="relative z-50 w-full shrink-0 bg-transparent border-b border-border/70 dark:border-transparent">
      <div className="flex h-14 items-center px-4 md:px-6">
        {/* Hamburger — mobile only */}
        <Button
          variant="ghost"
          size="icon"
          className="mr-2 h-8 w-8 md:hidden rounded-lg hover:bg-muted"
          onClick={() => window.dispatchEvent(new Event("toggle-mobile-sidebar"))}
          aria-label="Open navigation"
        >
          <Menu className="h-5 w-5" />
        </Button>

        {/* Brand */}
        <Link
          href="/dashboard"
          className="flex items-center transition-opacity hover:opacity-80 shrink-0"
        >
          <BrandLogo variant="full" size="sm" onDark={resolvedTheme === "dark"} />
        </Link>

        {/* Actions */}
        <div className="ml-auto flex items-center gap-2.5">
          {status === "loading" ? (
            <Skeleton className="h-9 w-9 rounded-full" />
          ) : session?.user ? (
            <>
              {/* Utility pill — frosted, subtle border, groups quick actions */}
              <div className="flex items-center gap-0.5 rounded-full border border-border/80 bg-muted/85 dark:bg-card/40 backdrop-blur-md px-1 py-0.5 shadow-sm dark:shadow-xs">
                <ThemeToggle />
                <NotificationCenter
                  onOpenSettings={() => setIsSettingsOpen(true)}
                />
                <ChatNotificationCenter />
              </div>
              <NotificationSettings
                open={isSettingsOpen}
                onOpenChange={setIsSettingsOpen}
              />

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    className="group relative h-9 gap-2 rounded-full pl-1 pr-2 sm:pr-3.5 hover:bg-muted dark:hover:bg-card/60 transition-all"
                  >
                    <span className="relative inline-flex shrink-0">
                      <UserAvatar
                        name={session.user.name}
                        image={navImage !== undefined ? navImage : (session.user.image ?? null)}
                        className="h-7 w-7 ring-2 ring-border/60 transition-all group-hover:ring-primary/50"
                      />
                      <span className="absolute bottom-0 right-0 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-background" />
                    </span>
                    <span className="hidden sm:block text-[13px] font-semibold tracking-tight truncate max-w-[120px] text-foreground">
                      {session.user.name}
                    </span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  className="w-56"
                  align="end"
                  forceMount
                >
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col space-y-1">
                      <p className="text-sm font-medium leading-none">
                        {session.user.name}
                      </p>
                      <p className="text-xs leading-none text-muted-foreground">
                        {session.user.email}
                      </p>
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link href="/profile" className="cursor-pointer">
                      <User className="mr-2 h-4 w-4" />
                      Profile
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/projects" className="cursor-pointer">
                      <KanbanSquare className="mr-2 h-4 w-4" />
                      Projects
                    </Link>
                  </DropdownMenuItem>
                  {isUserAdmin && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem asChild>
                        <Link href="/admin/users" className="cursor-pointer">
                          <Shield className="mr-2 h-4 w-4" />
                          Admin Panel
                        </Link>
                      </DropdownMenuItem>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="cursor-pointer text-destructive focus:text-destructive"
                    onClick={() => signOut({ callbackUrl: "/" })}
                  >
                    <LogOut className="mr-2 h-4 w-4" />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : null}
        </div>
      </div>
    </header>
  );
}
