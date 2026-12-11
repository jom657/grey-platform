"use client";

// Sidebar bottom block — utilities (theme / notifications / messages)
// and a user menu (avatar, name, dropdown). Pinned to the bottom of
// the sidebar so the entire chrome of the app lives in one column —
// no top navbar required.
//
// Layout responds to the sidebar's collapsed/expanded state:
//   - Expanded (~210px): utility icons in a horizontal pill +
//     user row with avatar + name + chevron.
//   - Collapsed (52px):  utility icons stacked vertically + a
//     compact avatar-only user trigger.
//
// The dropdown menu intentionally drops Projects + Admin Panel — those
// already live in the sidebar nav above and would be redundant here.

import Link from "next/link";
import { useEffect, useState } from "react";
import { signOut, useSession } from "next-auth/react";
import { LogOut, User as UserIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { NotificationCenter } from "@/components/notifications/notification-center";
import { NotificationSettings } from "@/components/notifications/notification-settings";
import { ChatNotificationCenter } from "@/components/chat/chat-notification-center";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "./user-avatar";
import { TourHelpButton } from "@/components/tour/TourHelpButton";
import { GuideHelpButton } from "./GuideHelpButton";
import { cn } from "@/lib/utils";

type Props = {
  collapsed: boolean;
};

export function SidebarFooter({ collapsed }: Props) {
  const { data: session, status } = useSession();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  // Mirrors the old navbar's hack: re-fetch the user's current image
  // from DB so a fresh upload shows up without waiting for JWT rotation.
  // Kept here for behavioral parity — drop it once session image is
  // reliably current.
  const [avatarImage, setAvatarImage] = useState<string | null | undefined>(
    undefined
  );

  useEffect(() => {
    if (!session?.user) return;
    fetch("/api/user/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setAvatarImage(data.image ?? null);
      });
  }, [session?.user?.id]);

  useEffect(() => {
    function onAvatarUpdated(e: Event) {
      const url = (e as CustomEvent<{ imageUrl: string }>).detail.imageUrl;
      setAvatarImage(url);
    }
    window.addEventListener("avatar-updated", onAvatarUpdated);
    return () => window.removeEventListener("avatar-updated", onAvatarUpdated);
  }, []);

  if (status === "loading") {
    return (
      <div
        className={cn(
          "border-t border-sidebar-border/60 shrink-0 px-2 py-2",
          collapsed ? "space-y-2" : "space-y-2"
        )}
      >
        <Skeleton className={cn("rounded-full", collapsed ? "h-7 w-7 mx-auto" : "h-9")} />
      </div>
    );
  }

  if (!session?.user) {
    // No session — sidebar shouldn't render anyway, but bail safely.
    return null;
  }

  const userName = session.user.name ?? "Account";
  const userEmail = session.user.email ?? "";
  const userRole = (session.user as { role?: string } | undefined)?.role;
  const avatarSrc =
    avatarImage !== undefined ? avatarImage : (session.user.image ?? null);

  const roleLabelMap: Record<string, string> = {
    ADMIN: "Admin",
    MANAGER: "Manager",
    MEMBER: "Member",
    CLIENT: "Client",
  };
  const subtitle = (userRole && roleLabelMap[userRole]) ?? userEmail;
  // The help guide is linked for the team only (ADMIN / MANAGER / MEMBER).
  const isTeam = userRole === "ADMIN" || userRole === "MANAGER" || userRole === "MEMBER";

  // ── User dropdown trigger ───────────────────────────────────
  // Collapsed: avatar-only icon button (tooltip surfaces name).
  // Expanded: identity block — avatar + name + role subtitle — the
  // whole row is the dropdown trigger so the click target matches
  // the visible identity. Right-hand icon cluster (theme / bell /
  // messages) sits as a sibling next to it.
  const userMenu = (
    <DropdownMenu>
      {collapsed ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-full p-0 hover:bg-sidebar-accent/80"
                aria-label={userName}
              >
                <UserAvatar
                  name={userName}
                  image={avatarSrc}
                  className="h-7 w-7"
                />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={12} className="text-xs">
            {userName}
          </TooltipContent>
        </Tooltip>
      ) : (
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            className="flex h-auto w-full min-w-0 items-center justify-start gap-1.5 rounded-md px-1 py-1 text-left hover:bg-sidebar-accent/80 transition-colors"
            aria-label={userName}
          >
            <UserAvatar
              name={userName}
              image={avatarSrc}
              className="h-6 w-6 shrink-0"
            />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[12px] font-medium leading-tight">
                {userName}
              </span>
              <span className="truncate text-[10px] leading-tight text-muted-foreground">
                {subtitle}
              </span>
            </div>
          </Button>
        </DropdownMenuTrigger>
      )}

      <DropdownMenuContent
        // Open upward — the trigger is pinned to the screen bottom.
        side="top"
        align={collapsed ? "start" : "end"}
        sideOffset={6}
        className="w-56"
        forceMount
      >
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col space-y-1">
            <p className="text-sm font-medium leading-none">{userName}</p>
            {userEmail && (
              <p className="text-xs leading-none text-muted-foreground">
                {userEmail}
              </p>
            )}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/profile" className="cursor-pointer">
            <UserIcon className="mr-2 h-4 w-4" />
            Settings
          </Link>
        </DropdownMenuItem>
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
  );

  return (
    <>
      {/* Subtle hairline above the footer block — separates it from
          the scrollable nav above without the heaviness of a full
          border. */}
      <div
        aria-hidden
        className="h-px shrink-0 mx-2 bg-gradient-to-r from-transparent via-sidebar-border to-transparent"
      />

      <div
        className={cn(
          "shrink-0",
          collapsed ? "px-1.5 py-2" : "px-1.5 py-2.5"
        )}
      >
        {/* Two layouts:
            - Collapsed (52px rail): four icons stacked vertically.
            - Expanded: identity block on the left (avatar + name +
              role subtitle, the whole row is the dropdown trigger) +
              a right-aligned cluster of utility icons (theme, bell,
              messages). */}
        {collapsed ? (
          <div className="flex flex-col items-center gap-1">
            {userMenu}
            <ThemeToggle />
            <NotificationCenter
              onOpenSettings={() => setIsSettingsOpen(true)}
            />
            <ChatNotificationCenter />
            {userRole === "CLIENT" && <TourHelpButton />}
            {isTeam && <GuideHelpButton />}
          </div>
        ) : (
          <div className="flex items-center gap-0.5">
            <div className="min-w-0 flex-1">{userMenu}</div>
            {/* Compact icon cluster: shrink the default size-9 ghost
                buttons to size-6 (24px) with ~13px svgs so all three
                fit snugly next to the name. Gap-0 → buttons share
                hover-bg boundaries without crowding the icons. */}
            <div className="flex shrink-0 items-center gap-0 [&_button]:size-6 [&_button]:rounded-md [&_svg]:!size-[13px]">
              <ThemeToggle />
              <NotificationCenter
                onOpenSettings={() => setIsSettingsOpen(true)}
              />
              <ChatNotificationCenter />
              {userRole === "CLIENT" && <TourHelpButton />}
              {isTeam && <GuideHelpButton />}
            </div>
          </div>
        )}
        <NotificationSettings
          open={isSettingsOpen}
          onOpenChange={setIsSettingsOpen}
        />
      </div>
    </>
  );
}
