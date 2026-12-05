"use client";

import { signOut } from "next-auth/react";

export function SignOutButton() {
  return (
    <button type="button" onClick={() => signOut({ callbackUrl: "/client-login" })} className="flex min-h-[44px] items-center text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground">
      Sign out
    </button>
  );
}
