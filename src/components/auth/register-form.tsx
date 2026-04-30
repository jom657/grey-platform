"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { registerUser, AuthState } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Lock, Mail, User } from "lucide-react";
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
        <div className="space-y-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground/80">
            Invitation issue
          </p>
          <h1 className="text-[32px] font-semibold leading-[1.1] tracking-tight">
            Invalid invitation
          </h1>
          <p className="text-sm text-muted-foreground">
            There was a problem with your invitation link.
          </p>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl bg-destructive/10 border border-destructive/25 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {invitationError}
        </div>

        <div className="space-y-4">
          <Link href="/register" className="block">
            <Button variant="outline" className="w-full h-11 rounded-xl">
              Register without invitation
            </Button>
          </Link>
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
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="space-y-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground/80">
          {invitation ? "You're invited" : "Get started"}
        </p>
        <h1 className="text-[32px] font-semibold leading-[1.1] tracking-tight">
          {invitation ? (
            <>
              Accept your{" "}
              <span
                className="text-brand-gradient"
                style={{
                  fontFamily: "var(--font-serif)",
                  fontStyle: "italic",
                  fontWeight: 400,
                  letterSpacing: "-0.02em",
                }}
              >
                invitation
              </span>
            </>
          ) : (
            <>
              Create your{" "}
              <span
                className="text-brand-gradient"
                style={{
                  fontFamily: "var(--font-serif)",
                  fontStyle: "italic",
                  fontWeight: 400,
                  letterSpacing: "-0.02em",
                }}
              >
                account
              </span>
            </>
          )}
        </h1>
        {invitation ? (
          <div className="flex items-center gap-2 flex-wrap text-sm text-muted-foreground">
            <span>{invitation.inviterName || "An administrator"} invited you as</span>
            <Badge
              variant="secondary"
              className="font-semibold bg-primary/12 text-primary ring-1 ring-inset ring-primary/25 rounded-md"
            >
              {roleDisplay}
            </Badge>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Enter your details to get started.
          </p>
        )}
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
        {invitation && (
          <>
            <input type="hidden" name="invitationToken" value={invitation.token} />
            <input type="hidden" name="email" value={invitation.email} />
          </>
        )}

        {/* Name */}
        <div className="space-y-1.5">
          <Label htmlFor="name" className="text-xs font-medium text-foreground/85">
            Full name
          </Label>
          <div className="relative">
            <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" />
            <Input
              id="name"
              name="name"
              type="text"
              placeholder="John Doe"
              defaultValue={invitation?.name || ""}
              required
              disabled={isPending}
              className="h-11 pl-10 rounded-xl bg-card/60 border-border/70 focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/20 transition-all"
              autoComplete="name"
            />
          </div>
        </div>

        {/* Email */}
        <div className="space-y-1.5">
          <Label htmlFor="email" className="text-xs font-medium text-foreground/85">
            Email address
          </Label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" />
            <Input
              id="email"
              name={invitation ? undefined : "email"}
              type="email"
              placeholder="name@company.com"
              defaultValue={invitation?.email || ""}
              required={!invitation}
              disabled={isPending}
              readOnly={!!invitation}
              className={`h-11 pl-10 rounded-xl border-border/70 focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/20 transition-all ${
                invitation ? "bg-muted/60 cursor-not-allowed" : "bg-card/60"
              }`}
              autoComplete="email"
            />
          </div>
          {invitation && (
            <p className="text-[11px] text-muted-foreground/80 pl-1">
              Email is locked to your invitation
            </p>
          )}
        </div>

        {/* Password */}
        <div className="space-y-1.5">
          <Label htmlFor="password" className="text-xs font-medium text-foreground/85">
            Password
          </Label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" />
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              placeholder="At least 6 characters"
              required
              minLength={6}
              disabled={isPending}
              className="h-11 pl-10 pr-10 rounded-xl bg-card/60 border-border/70 focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/20 transition-all"
              autoComplete="new-password"
            />
            <button
              type="button"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-muted-foreground/70 hover:text-foreground transition-colors"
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
          className="group relative w-full h-11 rounded-xl bg-brand-gradient text-white text-sm font-semibold shadow-[0_8px_24px_-8px_oklch(from_var(--primary)_l_c_h_/_0.55)] hover:shadow-[0_12px_28px_-8px_oklch(from_var(--primary)_l_c_h_/_0.7)] hover:opacity-95 transition-all"
        >
          {isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              {invitation ? "Complete registration" : "Create account"}
              <ArrowRight className="ml-1.5 h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </>
          )}
        </Button>
      </form>

      {/* Divider */}
      <div className="relative flex items-center gap-3 py-1">
        <div className="divider-soft flex-1" />
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/60">
          Already registered
        </span>
        <div className="divider-soft flex-1" />
      </div>

      {/* Sign in link */}
      <Link
        href="/login"
        className="group flex items-center justify-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <span>
          Have an account?{" "}
          <span className="font-semibold text-foreground group-hover:text-primary transition-colors">
            Sign in
          </span>
        </span>
        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/60 group-hover:text-primary group-hover:translate-x-0.5 transition-all" />
      </Link>
    </div>
  );
}
