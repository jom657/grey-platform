"use client";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

// Cohesive jewel-tone gradients + white initials. Anchored on the brand teal
// and biased cool (teal→violet, the app's own accent range) so avatars sit on
// the navy/teal canvas instead of fighting it — deep, not neon. A single warm
// accent + a neutral slate add variety without clashing.
// Class strings are fully literal so Tailwind can statically compile them.
const AVATAR_PALETTE = [
  "bg-gradient-to-br from-teal-500 to-cyan-600 text-white",
  "bg-gradient-to-br from-cyan-500 to-sky-600 text-white",
  "bg-gradient-to-br from-sky-500 to-blue-600 text-white",
  "bg-gradient-to-br from-blue-500 to-indigo-600 text-white",
  "bg-gradient-to-br from-indigo-500 to-violet-600 text-white",
  "bg-gradient-to-br from-violet-500 to-purple-700 text-white",
  "bg-gradient-to-br from-emerald-500 to-teal-600 text-white",
  "bg-gradient-to-br from-slate-500 to-slate-700 text-white",
  "bg-gradient-to-br from-rose-500 to-pink-700 text-white",
  "bg-gradient-to-br from-sky-600 to-indigo-700 text-white",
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
      <AvatarFallback className={`${fallbackClass} text-[10px] font-semibold tracking-wide shadow-sm ring-1 ring-inset ring-white/15`}>
        {initials}
      </AvatarFallback>
    </Avatar>
  );
}
