"use client";

import { useState, useTransition } from "react";
import { signIn } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { TRY_AGAIN_MESSAGE, joinErrorMessage } from "./join-error";

/**
 * Joins the team: signs in with the invite, which uses it up. Only this click
 * claims the invite; opening the page never does.
 */
export function JoinButton({ token }: { token: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function join() {
    setError(null);
    startTransition(async () => {
      let message: string | null;
      try {
        const result = await signIn("agency-invite", { token, redirectTo: "/portal", redirect: false });
        message = joinErrorMessage(result);
      } catch {
        message = TRY_AGAIN_MESSAGE;
      }
      if (message) {
        setError(message);
        return;
      }
      window.location.href = "/portal";
    });
  }

  return (
    <div className="space-y-3 pt-2">
      <Button type="button" className="w-full" onClick={join} disabled={pending}>
        {pending ? "Joining..." : "Join"}
      </Button>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
