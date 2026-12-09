// The team's all-client SEO Fixes view (per-client Scan now, caps, the queue), kept while portal SEO
// scans are refused (they need detection to read analytics_*). Linked from the /tools/seo-fixes overview.
import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { scopeAllowsFeature } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { Wrench } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { listSeoClients, listSeoFixes } from "@/actions/seo-fixes";
import { SeoFixesView } from "@/components/tools/seo-fixes/SeoFixesView";

export const dynamic = "force-dynamic";

export default async function SeoFixesAllClientsPage() {
  await requireAdminOrManager(); // any team role (blocks CLIENT)
  if (!(await scopeAllowsFeature(await getAgencyScope(), "tool:seo-fixes"))) return <FeatureNotEnabled />;
  const [initialFixes, initialClients] = await Promise.all([listSeoFixes({}), listSeoClients()]);

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8 space-y-6">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
            <Wrench className="h-3.5 w-3.5" />
            Tools · SEO Fixes · Team view
          </p>
          <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
        </div>
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight leading-none">SEO Fixes: all clients</h1>
          <p className="mt-2 max-w-2xl text-[13.5px] text-muted-foreground leading-relaxed">
            Recommended fixes for every client&apos;s site, ready to paste. Mark them done and see what they moved.
          </p>
        </div>
      </header>

      <SeoFixesView initialFixes={initialFixes} initialClients={initialClients} />
    </div>
  );
}
