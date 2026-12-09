import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { scopeAllowsFeature } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { Radio } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import {
  getLsaAccountMeta,
  listClientLsaLeads,
} from "@/actions/lsa-automation";
import { ClientLeadsView } from "@/components/tools/lsa/ClientLeadsView";
import { teamLsaLeadActions } from "@/components/tools/lsa/team-lead-actions";

export const dynamic = "force-dynamic";

export default async function ClientLeadsPage({
  params,
}: {
  params: Promise<{ lsaCustomerId: string }>;
}) {
  await requireAdminOrManager();
  if (!(await scopeAllowsFeature(await getAgencyScope(), "tool:lsa"))) return <FeatureNotEnabled />;
  const { lsaCustomerId } = await params;
  const [meta, leads] = await Promise.all([
    getLsaAccountMeta(lsaCustomerId),
    listClientLsaLeads(lsaCustomerId),
  ]);

  return (
    <div className="mx-auto max-w-[1200px] p-4 sm:p-6 lg:p-8 space-y-6">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-600 dark:text-emerald-400">
            <Radio className="h-3.5 w-3.5" />
            Tools · Local Services · Leads
          </p>
          <div className="flex-1 h-px bg-gradient-to-r from-emerald-500/40 via-border/60 to-transparent" />
        </div>
      </header>

      <ClientLeadsView
        lsaCustomerId={lsaCustomerId}
        businessName={meta.businessName}
        leads={leads}
        actions={teamLsaLeadActions(lsaCustomerId)}
        basePath="/tools/lsa"
      />
    </div>
  );
}
