"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { loginUser, AuthState } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Lock, Mail } from "lucide-react";

const initialState: AuthState = {};

export function LoginForm() {
  const [state, formAction, isPending] = useActionState(loginUser, initialState);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (state.success) {
      window.location.href = "/dashboard";
    }
  }, [state.success]);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="space-y-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Welcome back
        </p>
        <h1 className="text-[32px] font-semibold leading-[1.1] tracking-tight">
          Sign in to{" "}
          <span
            className="text-brand-gradient"
            style={{
              fontFamily: "var(--font-serif)",
              fontStyle: "italic",
              fontWeight: 400,
              letterSpacing: "-0.02em",
            }}
          >
            MagnetOS
          </span>
        </h1>
        <p className="text-sm text-muted-foreground">
          Continue where your team left off.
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
        {/* Email */}
        <div className="space-y-1.5">
          <Label htmlFor="email" className="text-xs font-medium text-foreground/85">
            Email address
          </Label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="email"
              name="email"
              type="email"
              placeholder="name@company.com"
              required
              disabled={isPending}
              className="h-11 pl-10 rounded-xl bg-card/60 border-border/70 focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/20 transition-all"
              autoComplete="email"
            />
          </div>
        </div>

        {/* Password */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="password" className="text-xs font-medium text-foreground/85">
              Password
            </Label>
            <Link
              href="/forgot-password"
              className="text-[11px] font-medium text-muted-foreground hover:text-primary underline-offset-4 hover:underline transition-colors"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              placeholder="Enter your password"
              required
              disabled={isPending}
              className="h-11 pl-10 pr-10 rounded-xl bg-card/60 border-border/70 focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/20 transition-all"
              autoComplete="current-password"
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

        {/* Submit — brand gradient with soft glow */}
        <Button
          type="submit"
          disabled={isPending}
          className="group relative w-full h-11 rounded-xl bg-brand-gradient text-white text-sm font-semibold shadow-[0_8px_24px_-8px_oklch(from_var(--primary)_l_c_h_/_0.55)] hover:shadow-[0_12px_28px_-8px_oklch(from_var(--primary)_l_c_h_/_0.7)] hover:opacity-95 transition-all"
        >
          {isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              Sign in
              <ArrowRight className="ml-1.5 h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </>
          )}
        </Button>
      </form>

      {/* Soft divider */}
      <div className="relative flex items-center gap-3 py-1">
        <div className="divider-soft flex-1" />
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          New here
        </span>
        <div className="divider-soft flex-1" />
      </div>

      {/* Sign up */}
      <Link
        href="/register"
        className="group flex items-center justify-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <span>
          Don&apos;t have an account?{" "}
          <span className="font-semibold text-foreground group-hover:text-primary transition-colors">
            Create one
          </span>
        </span>
        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary group-hover:translate-x-0.5 transition-all" />
      </Link>

      {/* Client deep-link */}
      <Link
        href="/client-login"
        className="group flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground transition-colors"
      >
        <span>
          Are you a client?{" "}
          <span className="font-semibold text-foreground group-hover:text-primary transition-colors">
            Sign in with email code
          </span>
        </span>
        <ArrowRight className="h-3 w-3 text-muted-foreground group-hover:text-primary group-hover:translate-x-0.5 transition-all" />
      </Link>
    </div>
  );
}
