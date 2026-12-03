"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Eye } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { setAgencyScope } from "@/actions/agencies";
import { startAgencyPreview } from "@/actions/agency-preview";

/**
 * Shown on every team page while one agency is chosen in the switcher.
 * Display scope only (never access control). Preview as agency is ADMIN only
 * and re-checked in the action; it is the same action the agency page uses.
 */
export function AgencyWorkspaceBanner({
  agency,
  canPreview = false,
}: {
  agency: { id: string; name: string } | null;
  canPreview?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!agency) return null;

  function back() {
    start(async () => {
      await setAgencyScope(null);
      router.refresh();
    });
  }

  function preview() {
    if (!agency) return;
    start(async () => {
      const r = await startAgencyPreview(agency.id);
      if (r && !r.ok) toast.error(r.error);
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
        {canPreview && (
          <Button type="button" variant="outline" size="sm" onClick={preview} disabled={pending}>
            <Eye className="h-4 w-4" />
            Preview as agency
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" onClick={back} disabled={pending}>
          <ArrowLeft className="h-4 w-4" />
          Back to all agencies
        </Button>
      </div>
    </div>
  );
}
