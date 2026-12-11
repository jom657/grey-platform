"use client";

import { useSearchParams } from "next/navigation";
import { ResetPasswordForm } from "./reset-password-form";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { authTitleClass } from "@/components/auth/auth-ui";

export function ResetPasswordFormWrapper() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  if (!token) {
    return (
      <div className="space-y-8">
        <div className="space-y-3">
          <h1 className={authTitleClass}>Invalid link</h1>
          <p className="text-muted-foreground">This password reset link is missing or invalid.</p>
        </div>
        <div className="flex items-center gap-2.5 rounded-lg bg-destructive/10 border border-destructive/20 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          No reset token found.{" "}
          <Link href="/forgot-password" className="underline font-medium">
            Request a new link
          </Link>
        </div>
      </div>
    );
  }

  return <ResetPasswordForm token={token} />;
}
