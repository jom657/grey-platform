"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { registerUser, AuthState } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, Eye, EyeOff, Loader2, Mail, UserPlus } from "lucide-react";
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

  // Show error if invitation is invalid
  if (invitationError) {
    return (
      <div className="space-y-8">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold tracking-tight">Invalid Invitation</h1>
          <p className="text-muted-foreground">
            There was a problem with your invitation
          </p>
        </div>

        <div className="flex items-center gap-2.5 rounded-lg bg-destructive/10 border border-destructive/20 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {invitationError}
        </div>

        <div className="space-y-4">
          <Link href="/register" className="block">
            <Button variant="outline" className="w-full h-11">
              Register without invitation
            </Button>
          </Link>
          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <Link
              href="/login"
              className="font-medium text-primary hover:text-primary/80 underline-offset-4 hover:underline transition-colors"
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">
          {invitation ? "Accept Invitation" : "Create an account"}
        </h1>
        <p className="text-muted-foreground">
          {invitation ? (
            <span className="flex items-center gap-2 flex-wrap">
              {invitation.inviterName || "An administrator"} invited you as
              <Badge variant="secondary" className="font-medium">
                {roleDisplay}
              </Badge>
            </span>
          ) : (
            "Enter your details to get started"
          )}
        </p>
      </div>

      {/* Error */}
      {state.error && (
        <div className="flex items-center gap-2.5 rounded-lg bg-destructive/10 border border-destructive/20 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {state.error}
        </div>
      )}

      {/* Form */}
      <form action={formAction} className="space-y-5">
        {invitation && (
          <>
            <input type="hidden" name="invitationToken" value={invitation.token} />
            <input type="hidden" name="email" value={invitation.email} />
          </>
        )}

        <div className="space-y-2">
          <Label htmlFor="name" className="text-sm font-medium">
            Full name
          </Label>
          <Input
            id="name"
            name="name"
            type="text"
            placeholder="John Doe"
            defaultValue={invitation?.name || ""}
            required
            disabled={isPending}
            className="h-11"
            autoComplete="name"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="email" className="text-sm font-medium">
            Email address
          </Label>
          <div className="relative">
            <Input
              id="email"
              name={invitation ? undefined : "email"}
              type="email"
              placeholder="name@company.com"
              defaultValue={invitation?.email || ""}
              required={!invitation}
              disabled={isPending}
              readOnly={!!invitation}
              className={`h-11 ${invitation ? "bg-muted pr-10" : ""}`}
              autoComplete="email"
            />
            {invitation && (
              <Mail className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            )}
          </div>
          {invitation && (
            <p className="text-xs text-muted-foreground">
              Email is locked to your invitation
            </p>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="password" className="text-sm font-medium">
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
              className="h-11 pr-10"
              autoComplete="new-password"
            />
            <button
              type="button"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => setShowPassword(!showPassword)}
              tabIndex={-1}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        <Button type="submit" className="w-full h-11 text-sm font-medium" disabled={isPending}>
          {isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <UserPlus className="mr-2 h-4 w-4" />
          )}
          {invitation ? "Complete Registration" : "Create account"}
        </Button>
      </form>

      {/* Divider */}
      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t" />
        </div>
        <div className="relative flex justify-center text-xs uppercase">
          <span className="bg-background px-2 text-muted-foreground">
            Already registered?
          </span>
        </div>
      </div>

      {/* Sign in link */}
      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link
          href="/login"
          className="font-medium text-primary hover:text-primary/80 underline-offset-4 hover:underline transition-colors"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
