// Tools → Business Profile → Unlinked locations (team only): Google locations on no client yet, with
// the auto-match backfill. Moved here from the old all-client GBP page.
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { scopeAllowsFeature } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getGbpConfigured, listUnlinkedGbpLocations } from "@/actions/gbp";
import { GbpUnlinkedLocations } from "@/components/tools/gbp/GbpTeamControls";

export const dynamic = "force-dynamic";

export default async function GbpUnlinkedPage() {
  await requireAdminOrManager();
  if (!(await scopeAllowsFeature(await getAgencyScope(), "tool:gbp"))) return <FeatureNotEnabled />;
  const configured = await getGbpConfigured();
  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-6 lg:p-8">
      <Link href="/tools/gbp" className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground">
        <ChevronLeft className="h-3.5 w-3.5" /> Business Profile
      </Link>
      {configured ? (
        <GbpUnlinkedLocations locations={await listUnlinkedGbpLocations()} />
      ) : (
        <div className="rounded-2xl border border-dashed border-border/60 px-6 py-10 text-center">
          <p className="text-[14px] font-medium">Google Business Profile isn&apos;t configured</p>
          <p className="mt-1.5 text-[12.5px] text-muted-foreground">
            Connect the platform Google account under Settings → Agencies, then reload.
          </p>
        </div>
      )}
    </div>
  );
}
