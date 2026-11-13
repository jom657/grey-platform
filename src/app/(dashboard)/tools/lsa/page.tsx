import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { scopeAllowsFeature } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { Radio } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { listLsaAccounts } from "@/actions/lsa-automation";
import { LsaAutomationView } from "@/components/tools/lsa/LsaAutomationView";

export const dynamic = "force-dynamic";

export default async function LsaAutomationPage() {
  await requireAdminOrManager();
  if (!(await scopeAllowsFeature(await getAgencyScope(), "tool:lsa"))) return <FeatureNotEnabled />;
  const accounts = await listLsaAccounts();
  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8 space-y-6">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-600 dark:text-emerald-400">
            <Radio className="h-3.5 w-3.5" />
            Tools · Local Services
          </p>
          <div className="flex-1 h-px bg-gradient-to-r from-emerald-500/40 via-border/60 to-transparent" />
        </div>
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight leading-none">
            LSA Auto-Reply
          </h1>
          <p className="mt-2 max-w-2xl text-[13.5px] text-muted-foreground leading-relaxed">
            Instantly reply to Google Local Services message leads and keep
            following up until they respond. Turn it on per client, then tune the
            reply, follow-up cadence, and after-hours behavior.
          </p>
        </div>
      </header>

      <LsaAutomationView accounts={accounts} />
    </div>
  );
}
