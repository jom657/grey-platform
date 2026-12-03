"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CheckCircle2, XCircle, Loader2, Mail, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { usePlatformBrand } from "@/components/shared/brand-context";

type UnsubscribeStatus = "loading" | "confirm" | "success" | "error";

function UnsubscribeContent() {
  const brandName = usePlatformBrand().name;
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const [status, setStatus] = useState<UnsubscribeStatus>("confirm");
  const [error, setError] = useState<string>("");
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setError("Invalid or missing unsubscribe token");
    }
  }, [token]);

  const handleUnsubscribe = async () => {
    if (!token) return;

    setIsProcessing(true);
    try {
      const response = await fetch("/api/email/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });

      const data = await response.json();

      if (!response.ok) {
        setStatus("error");
        setError(data.error || "Failed to unsubscribe");
      } else {
        setStatus("success");
      }
    } catch {
      setStatus("error");
      setError("Failed to unsubscribe. Please try again.");
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <CardContent className="space-y-4">
      {status === "confirm" && (
        <>
          <p className="text-center text-muted-foreground">
            Are you sure you want to unsubscribe from email notifications?
            You will no longer receive task assignments, reminders, or digest emails.
          </p>
          <div className="flex flex-col gap-2">
            <Button
              onClick={handleUnsubscribe}
              disabled={isProcessing}
              variant="destructive"
              className="w-full"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Unsubscribing...
                </>
              ) : (
                "Yes, unsubscribe me"
              )}
            </Button>
            <Button asChild variant="outline" className="w-full">
              <Link href="/dashboard">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Go back to dashboard
              </Link>
            </Button>
          </div>
        </>
      )}

      {status === "success" && (
        <div className="text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-100 dark:bg-green-900">
            <CheckCircle2 className="h-6 w-6 text-green-600 dark:text-green-400" />
          </div>
          <div>
            <p className="font-medium text-lg">Successfully unsubscribed</p>
            <p className="text-muted-foreground mt-1">
              You will no longer receive email notifications from {brandName}.
            </p>
          </div>
          <p className="text-sm text-muted-foreground">
            You can re-enable email notifications anytime from your{" "}
            <Link href="/profile" className="text-primary hover:underline">
              profile settings
            </Link>
            .
          </p>
          <Button asChild className="w-full mt-4">
            <Link href="/dashboard">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Go to dashboard
            </Link>
          </Button>
        </div>
      )}

      {status === "error" && (
        <div className="text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-100 dark:bg-red-900">
            <XCircle className="h-6 w-6 text-red-600 dark:text-red-400" />
          </div>
          <div>
            <p className="font-medium text-lg">Unsubscribe failed</p>
            <p className="text-muted-foreground mt-1">{error}</p>
          </div>
          <p className="text-sm text-muted-foreground">
            If you continue to have issues, please contact support or manage your
            preferences from your{" "}
            <Link href="/profile" className="text-primary hover:underline">
              profile settings
            </Link>
            .
          </p>
          <Button asChild variant="outline" className="w-full mt-4">
            <Link href="/dashboard">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Go to dashboard
            </Link>
          </Button>
        </div>
      )}
    </CardContent>
  );
}

function LoadingContent() {
  return (
    <CardContent className="flex items-center justify-center py-8">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </CardContent>
  );
}

export default function UnsubscribePage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <Mail className="h-6 w-6 text-primary" />
          </div>
          <CardTitle className="text-2xl">Email Notifications</CardTitle>
          <CardDescription>
            Manage your email notification preferences
          </CardDescription>
        </CardHeader>
        <Suspense fallback={<LoadingContent />}>
          <UnsubscribeContent />
        </Suspense>
      </Card>
    </div>
  );
}
