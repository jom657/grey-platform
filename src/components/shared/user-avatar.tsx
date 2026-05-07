"use client";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

const AVATAR_PALETTE = [
  "bg-blue-500/15 text-blue-700 dark:text-blue-200",
  "bg-emerald-500/15 text-emerald-700 dark:text-emerald-200",
  "bg-amber-500/20 text-amber-700 dark:text-amber-200",
  "bg-violet-500/15 text-violet-700 dark:text-violet-200",
  "bg-rose-500/15 text-rose-700 dark:text-rose-200",
  "bg-cyan-500/15 text-cyan-700 dark:text-cyan-200",
  "bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-200",
  "bg-teal-500/15 text-teal-700 dark:text-teal-200",
];

function colorFromKey(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash << 5) - hash + key.charCodeAt(i);
    hash |= 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

interface UserAvatarProps {
  name?: string | null;
  image?: string | null;
  id?: string | null;
  className?: string;
}

export function UserAvatar({ name, image, id, className }: UserAvatarProps) {
  const initials = name
    ? name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "??";

  const fallbackClass = colorFromKey(id ?? name ?? "??");

  return (
    <Avatar className={className}>
      <AvatarImage src={image || undefined} alt={name || "User"} />
      <AvatarFallback className={`${fallbackClass} text-[10px] font-semibold`}>
        {initials}
      </AvatarFallback>
    </Avatar>
  );
}
