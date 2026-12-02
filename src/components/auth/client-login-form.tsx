"use client";

import { useState, useEffect, useTransition } from "react";
import Link from "next/link";
import { signIn } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertCircle, ArrowRight, Loader2, Mail, KeyRound } from "lucide-react";
import { requestClientCode } from "@/actions/client-auth";

type Step = "email" | "code";

interface ClientLoginFormProps {
  initialEmail?: string;
  /** The signed brand token from a welcome link (`?b=`), passed back with the code request. */
  brandToken?: string;
}

export function ClientLoginForm({ initialEmail = "", brandToken }: ClientLoginFormProps) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [resendEnabled, setResendEnabled] = useState(false);

  // Countdown
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => {
      const ms = expiresAt - Date.now();
      setSecondsLeft(Math.max(0, Math.floor(ms / 1000)));
    };
    tick();
    const i = setInterval(tick, 1000);
    return () => clearInterval(i);
  }, [expiresAt]);

  // Resend lockout — 30s after each code request
  useEffect(() => {
    if (step !== "code") return;
    setResendEnabled(false);
    const t = setTimeout(() => setResendEnabled(true), 30_000);
    return () => clearTimeout(t);
  }, [step, expiresAt]);

  function requestCode(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await requestClientCode(email, brandToken ?? null);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setExpiresAt(Date.now() + result.expiresInSeconds * 1000);
      setStep("code");
    });
  }

  function submitCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await signIn("client-code", {
        email,
        code,
        redirect: false,
      });
      if (!result || result.error) {
        setError("Invalid or expired code.");
        return;
      }
      window.location.href = "/dashboard";
    });
  }

  const mm = Math.floor(secondsLeft / 60);
  const ss = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="space-y-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Client sign-in
        </p>
        <h1 className="text-[32px] font-semibold leading-[1.1] tracking-tight">
          {step === "email" ? (
            <>
              No passwords —{" "}
              <span
                className="text-brand-gradient"
                style={{
                  fontFamily: "var(--font-serif)",
                  fontStyle: "italic",
                  fontWeight: 400,
                  letterSpacing: "-0.02em",
                }}
              >
                just easy access.
              </span>
            </>
          ) : (
            "Enter your code"
          )}
        </h1>
        <p className="text-sm text-muted-foreground">
          {step === "email"
            ? "Enter your email and we'll send you a 6-digit sign-in code."
            : `Sent to ${email}. Code expires in ${mm}:${ss}.`}
        </p>
      </div>

      {error && (
        <div className="flex items-center gap-2.5 rounded-xl bg-destructive/10 border border-destructive/25 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {step === "email" ? (
        <form onSubmit={requestCode} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email" className="text-xs font-medium text-foreground/85">
              Email address
            </Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                required
                disabled={isPending}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-11 pl-10 rounded-xl bg-card/60 border-border/70 focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/20 transition-all"
              />
            </div>
          </div>

          <Button
            type="submit"
            disabled={isPending || !email}
            className="group relative w-full h-11 rounded-xl bg-brand-gradient text-white text-sm font-semibold shadow-[0_8px_24px_-8px_oklch(from_var(--primary)_l_c_h_/_0.55)] hover:shadow-[0_12px_28px_-8px_oklch(from_var(--primary)_l_c_h_/_0.7)] hover:opacity-95 transition-all"
          >
            {isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                Send sign-in code
                <ArrowRight className="ml-1.5 h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </>
            )}
          </Button>
        </form>
      ) : (
        <form onSubmit={submitCode} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="code" className="text-xs font-medium text-foreground/85">
              6-digit code
            </Label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                placeholder="000000"
                required
                autoFocus
                disabled={isPending}
                value={code}
                onChange={(e) =>
                  setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                className="h-11 pl-10 rounded-xl bg-card/60 border-border/70 font-mono text-lg tracking-[0.4em] focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/20 transition-all"
              />
            </div>
          </div>

          <Button
            type="submit"
            disabled={isPending || code.length !== 6}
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

          <div className="flex items-center justify-between text-[12px] pt-1">
            <button
              type="button"
              onClick={() => {
                setStep("email");
                setCode("");
                setError(null);
              }}
              className="text-muted-foreground hover:text-foreground transition-colors"
            >
              ← Use a different email
            </button>
            <button
              type="button"
              onClick={() => requestCode()}
              disabled={!resendEnabled || isPending}
              className="font-medium text-primary hover:underline disabled:text-muted-foreground disabled:no-underline disabled:cursor-not-allowed"
            >
              Resend code
            </button>
          </div>
        </form>
      )}

      {/* Soft divider */}
      <div className="relative flex items-center gap-3 py-1">
        <div className="divider-soft flex-1" />
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Team member
        </span>
        <div className="divider-soft flex-1" />
      </div>

      <Link
        href="/login"
        className="group flex items-center justify-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <span>
          Internal team?{" "}
          <span className="font-semibold text-foreground group-hover:text-primary transition-colors">
            Sign in with password
          </span>
        </span>
        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary group-hover:translate-x-0.5 transition-all" />
      </Link>
    </div>
  );
}
