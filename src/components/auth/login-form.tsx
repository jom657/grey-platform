"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { loginUser, AuthState } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { usePlatformBrand } from "@/components/shared/brand-context";
import {
  AuthAlert,
  AuthHeading,
  authInputClass,
  authLabelClass,
  authSubmitClass,
} from "@/components/auth/auth-ui";

const initialState: AuthState = {};

export function LoginForm() {
  const [state, formAction, isPending] = useActionState(loginUser, initialState);
  const [showPassword, setShowPassword] = useState(false);
  const brand = usePlatformBrand();

  useEffect(() => {
    if (state.success) {
      window.location.href = "/dashboard";
    }
  }, [state.success]);

  return (
    <div className="space-y-9">
      <AuthHeading title="Sign in">
        {brand.name} team accounts sign in with email and password.
      </AuthHeading>

      {state.error && (
        <AuthAlert>
          {state.error === "Invalid credentials" ? (
            <>
              That email and password don&apos;t match. Check them and try again, or{" "}
              <Link href="/forgot-password" className="font-semibold underline underline-offset-4">
                reset your password
              </Link>
              .
            </>
          ) : (
            state.error
          )}
        </AuthAlert>
      )}

      <form action={formAction} className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="email" className={authLabelClass}>
            Email
          </Label>
          <Input
            id="email"
            name="email"
            type="email"
            placeholder="name@agency.com"
            required
            disabled={isPending}
            className={authInputClass}
            autoComplete="email"
            autoFocus
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-4">
            <Label htmlFor="password" className={authLabelClass}>
              Password
            </Label>
            <Link
              href="/forgot-password"
              className="text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              required
              disabled={isPending}
              className={`${authInputClass} pr-12`}
              autoComplete="current-password"
            />
            <button
              type="button"
              className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <Button type="submit" disabled={isPending} className={`${authSubmitClass} mt-2`}>
          {isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Signing in
            </>
          ) : (
            "Sign in"
          )}
        </Button>
      </form>

      <p className="border-t border-border pt-6 text-sm leading-relaxed text-muted-foreground">
        Agency staff or client?{" "}
        <Link
          href="/client-login"
          className="font-semibold text-foreground underline decoration-primary/50 underline-offset-4 transition-colors hover:decoration-primary"
        >
          Sign in with an email code
        </Link>
      </p>
    </div>
  );
}
