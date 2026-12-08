"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setAgencyScope } from "@/actions/agencies";

/**
 * Shown on every team page while one agency is chosen in the switcher.
 * Display scope only (never access control). Links to the agency's own portal.
 */
export function AgencyWorkspaceBanner({ agency }: { agency: { id: string; name: string } | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!agency) return null;

  function back() {
    start(async () => {
      await setAgencyScope(null);
      router.refresh();
    });
  }

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-primary/10 px-4 py-2 text-sm sm:px-6 lg:px-8"
    >
      <p className="min-w-0 truncate text-foreground">
        You&apos;re working in <span className="font-semibold">{agency.name}</span>
      </p>
      <div className="flex items-center gap-2">
        <Button asChild variant="outline" size="sm">
          <Link href="/portal">
            <ExternalLink className="h-4 w-4" />
            Open agency view
          </Link>
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={back} disabled={pending}>
          <ArrowLeft className="h-4 w-4" />
          Back to all agencies
        </Button>
      </div>
    </div>
  );
}
