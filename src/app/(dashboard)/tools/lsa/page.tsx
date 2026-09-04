import { requireAdminOrManager } from "@/lib/agents/auth";
import { listLsaAccounts } from "@/actions/lsa-automation";
import { LsaAutomationView } from "@/components/tools/lsa/LsaAutomationView";

export const dynamic = "force-dynamic";

export default async function LsaAutomationPage() {
  await requireAdminOrManager();
  const accounts = await listLsaAccounts();
  return (
    <div className="p-4 sm:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">LSA Automation</h1>
        <p className="text-sm text-muted-foreground">
          Auto-reply to Google Local Services message leads. Enable per client and configure the reply + follow-up sequence.
        </p>
      </div>
      <LsaAutomationView accounts={accounts} />
    </div>
  );
}
