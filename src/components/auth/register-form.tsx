"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { registerUser, AuthState } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authInputClass, authLabelClass, authSubmitClass, authTitleClass } from "@/components/auth/auth-ui";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, Eye, EyeOff, Loader2 } from "lucide-react";
import { Role } from "@prisma/client";

const initialState: AuthState = {};

interface InvitationData {
  token: string;
  email: string;
  name: string | null;
  role: Role;
  inviterName: string | null;
}

interface RegisterFormProps {
  invitation?: InvitationData | null;
  invitationError?: string | null;
}

export function RegisterForm({ invitation, invitationError }: RegisterFormProps) {
  const router = useRouter();
  const [state, formAction, isPending] = useActionState(registerUser, initialState);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (state.success) {
      router.push("/login?registered=true");
    }
  }, [state.success, router]);

  const roleDisplay = invitation?.role
    ? invitation.role.charAt(0) + invitation.role.slice(1).toLowerCase()
    : null;

  // Invalid invitation
  if (invitationError) {
    return (
      <div className="space-y-8">
        <div className="space-y-3">
          <h1 className={authTitleClass}>Invalid invitation</h1>
          <p className="text-sm text-muted-foreground">
            There was a problem with your invitation link.
          </p>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl bg-destructive/10 border border-destructive/25 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {invitationError}
        </div>

        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link
            href="/login"
            className="font-semibold text-foreground hover:text-primary underline-offset-4 hover:underline transition-colors"
          >
            Sign in
          </Link>
        </p>
      </div>
    );
  }

  // Public self-registration is disabled — the register page redirects here
  // only with a valid invitation. If somehow rendered without one, there's
  // nothing to accept.
  if (!invitation) {
    return null;
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="space-y-3">
        <h1 className={authTitleClass}>Accept your invitation</h1>
        <div className="flex items-center gap-2 flex-wrap text-sm text-muted-foreground">
          <span>{invitation.inviterName || "An administrator"} invited you as</span>
          <Badge
            variant="secondary"
            className="font-semibold bg-primary/12 text-primary ring-1 ring-inset ring-primary/25 rounded-md"
          >
            {roleDisplay}
          </Badge>
        </div>
      </div>

      {/* Error */}
      {state.error && (
        <div className="flex items-center gap-2.5 rounded-xl bg-destructive/10 border border-destructive/25 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {state.error}
        </div>
      )}

      {/* Form */}
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="invitationToken" value={invitation.token} />
        <input type="hidden" name="email" value={invitation.email} />

        {/* Name */}
        <div className="space-y-1.5">
          <Label htmlFor="name" className={authLabelClass}>
            Full name
          </Label>
          <div className="relative">
            <Input
              id="name"
              name="name"
              type="text"
              placeholder="John Doe"
              defaultValue={invitation.name || ""}
              required
              disabled={isPending}
              className={authInputClass}
              autoComplete="name"
            />
          </div>
        </div>

        {/* Email */}
        <div className="space-y-1.5">
          <Label htmlFor="email" className={authLabelClass}>
            Email address
          </Label>
          <div className="relative">
            <Input
              id="email"
              type="email"
              placeholder="name@company.com"
              defaultValue={invitation.email}
              disabled={isPending}
              readOnly
              className={`${authInputClass} cursor-not-allowed bg-muted`}
              autoComplete="email"
            />
          </div>
          <p className="text-[11px] text-muted-foreground pl-1">
            Email is locked to your invitation
          </p>
        </div>

        {/* Password */}
        <div className="space-y-1.5">
          <Label htmlFor="password" className={authLabelClass}>
            Password
          </Label>
          <div className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              placeholder="At least 6 characters"
              required
              minLength={6}
              disabled={isPending}
              className={`${authInputClass} pr-12`}
              autoComplete="new-password"
            />
            <button
              type="button"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => setShowPassword(!showPassword)}
              tabIndex={-1}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Submit */}
        <Button
          type="submit"
          disabled={isPending}
          className={authSubmitClass}
        >
          {isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              Complete registration
            </>
          )}
        </Button>
      </form>

      <p className="border-t border-border pt-6 text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link
          href="/login"
          className="font-semibold text-foreground underline decoration-primary/50 underline-offset-4 transition-colors hover:decoration-primary"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
