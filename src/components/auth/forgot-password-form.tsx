"use client";

import { useActionState } from "react";
import Link from "next/link";
import { requestPasswordReset, AuthState } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authInputClass, authLabelClass, authSubmitClass, authTitleClass } from "@/components/auth/auth-ui";
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2 } from "lucide-react";

const initialState: AuthState = {};

export function ForgotPasswordForm() {
  const [state, formAction, isPending] = useActionState(requestPasswordReset, initialState);

  if (state.success) {
    return (
      <div className="space-y-8">
        <div className="space-y-3">
          <h1 className={authTitleClass}>Check your inbox</h1>
          <p className="text-sm text-muted-foreground">
            If an account exists for that address, we&apos;ve sent a password reset link.
          </p>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-3 text-sm text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Check your inbox and spam folder.</span>
        </div>

        <Link
          href="/login"
          className="group flex items-center justify-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary group-hover:-translate-x-0.5 transition-all" />
          <span className="font-semibold text-foreground group-hover:text-primary transition-colors">
            Back to sign in
          </span>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="space-y-3">
        <h1 className={authTitleClass}>Forgot your password?</h1>
        <p className="text-sm text-muted-foreground">
          Enter your email and we&apos;ll send you a reset link.
        </p>
      </div>

      {/* Error */}
      {state.error && (
        <div className="flex items-center gap-2.5 rounded-xl bg-destructive/10 border border-destructive/25 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{state.error}</span>
        </div>
      )}

      {/* Form */}
      <form action={formAction} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="email" className={authLabelClass}>
            Email address
          </Label>
          <div className="relative">
            <Input
              id="email"
              name="email"
              type="email"
              placeholder="name@company.com"
              required
              disabled={isPending}
              className={authInputClass}
              autoComplete="email"
            />
          </div>
        </div>

        <Button
          type="submit"
          disabled={isPending}
          className={authSubmitClass}
        >
          {isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              Send reset link
            </>
          )}
        </Button>
      </form>

      <Link
        href="/login"
        className="group flex items-center justify-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary group-hover:-translate-x-0.5 transition-all" />
        <span>
          Remember it?{" "}
          <span className="font-semibold text-foreground group-hover:text-primary transition-colors">
            Back to sign in
          </span>
        </span>
      </Link>
    </div>
  );
}
