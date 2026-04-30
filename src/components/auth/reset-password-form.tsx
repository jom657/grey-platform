"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { resetPassword, AuthState } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, Loader2, Lock } from "lucide-react";

const initialState: AuthState = {};

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, formAction, isPending] = useActionState(resetPassword, initialState);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  useEffect(() => {
    if (state.success) {
      setTimeout(() => {
        window.location.href = "/login";
      }, 3000);
    }
  }, [state.success]);

  if (state.success) {
    return (
      <div className="space-y-8">
        <div className="space-y-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground/80">
            All set
          </p>
          <h1 className="text-[32px] font-semibold leading-[1.1] tracking-tight">
            Password{" "}
            <span
              className="text-brand-gradient"
              style={{
                fontFamily: "var(--font-serif)",
                fontStyle: "italic",
                fontWeight: 400,
                letterSpacing: "-0.02em",
              }}
            >
              updated
            </span>
          </h1>
          <p className="text-sm text-muted-foreground">
            Your password has been reset successfully.
          </p>
        </div>
        <div className="flex items-center gap-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-3 text-sm text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Redirecting you to sign in…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="space-y-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground/80">
          Set new password
        </p>
        <h1 className="text-[32px] font-semibold leading-[1.1] tracking-tight">
          Reset your{" "}
          <span
            className="text-brand-gradient"
            style={{
              fontFamily: "var(--font-serif)",
              fontStyle: "italic",
              fontWeight: 400,
              letterSpacing: "-0.02em",
            }}
          >
            password
          </span>
        </h1>
        <p className="text-sm text-muted-foreground">
          Enter your new password below.
        </p>
      </div>

      {/* Error */}
      {state.error && (
        <div className="flex items-center gap-2.5 rounded-xl bg-destructive/10 border border-destructive/25 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>
            {state.error}{" "}
            {state.error.includes("expired") && (
              <Link href="/forgot-password" className="font-semibold underline">
                Request a new link
              </Link>
            )}
          </span>
        </div>
      )}

      {/* Form */}
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="token" value={token} />

        {/* New password */}
        <div className="space-y-1.5">
          <Label htmlFor="password" className="text-xs font-medium text-foreground/85">
            New password
          </Label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" />
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              placeholder="At least 6 characters"
              required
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

        {/* Confirm password */}
        <div className="space-y-1.5">
          <Label htmlFor="confirmPassword" className="text-xs font-medium text-foreground/85">
            Confirm new password
          </Label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" />
            <Input
              id="confirmPassword"
              name="confirmPassword"
              type={showConfirm ? "text" : "password"}
              placeholder="Repeat your new password"
              required
              disabled={isPending}
              className="h-11 pl-10 pr-10 rounded-xl bg-card/60 border-border/70 focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/20 transition-all"
              autoComplete="new-password"
            />
            <button
              type="button"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-muted-foreground/70 hover:text-foreground transition-colors"
              onClick={() => setShowConfirm(!showConfirm)}
              tabIndex={-1}
              aria-label={showConfirm ? "Hide password" : "Show password"}
            >
              {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <Button
          type="submit"
          disabled={isPending}
          className="group relative w-full h-11 rounded-xl bg-brand-gradient text-white text-sm font-semibold shadow-[0_8px_24px_-8px_oklch(from_var(--primary)_l_c_h_/_0.55)] hover:shadow-[0_12px_28px_-8px_oklch(from_var(--primary)_l_c_h_/_0.7)] hover:opacity-95 transition-all"
        >
          {isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              Set new password
              <ArrowRight className="ml-1.5 h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </>
          )}
        </Button>
      </form>

      <Link
        href="/login"
        className="group flex items-center justify-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5 text-muted-foreground/60 group-hover:text-primary group-hover:-translate-x-0.5 transition-all" />
        <span className="font-semibold text-foreground group-hover:text-primary transition-colors">
          Back to sign in
        </span>
      </Link>
    </div>
  );
}
