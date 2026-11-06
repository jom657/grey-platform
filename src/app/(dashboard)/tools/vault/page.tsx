import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { scopeAllowsFeature } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { KeyRound } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getVaultStatus } from "@/actions/vault";
import { VaultView } from "@/components/tools/vault/VaultView";

export const dynamic = "force-dynamic";

export default async function VaultPage() {
  await requireAdminOrManager(); // any team role; CLIENT users are rejected
  if (!(await scopeAllowsFeature(await getAgencyScope(), "tool:vault"))) return <FeatureNotEnabled />;
  const status = await getVaultStatus();

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8 space-y-6">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-600 dark:text-emerald-400">
            <KeyRound className="h-3.5 w-3.5" />
            Tools · Vault
          </p>
          <div className="flex-1 h-px bg-gradient-to-r from-emerald-500/40 via-border/60 to-transparent" />
        </div>
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight leading-none">Credentials</h1>
          <p className="mt-2 max-w-2xl text-[13.5px] text-muted-foreground leading-relaxed">
            Company and client logins, stored in Vaultwarden. Passwords stay hidden until you reveal them, and every
            reveal is logged.
          </p>
        </div>
      </header>

      {status.configured ? (
        <VaultView status={status} />
      ) : (
        <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-12 text-center">
          <p className="text-[14px] font-semibold">Vault isn&apos;t connected yet</p>
          <p className="mt-1 mx-auto max-w-md text-[12.5px] text-muted-foreground leading-relaxed">
            Set <code className="font-mono">VAULT_BRIDGE_URL</code> and <code className="font-mono">VAULT_BRIDGE_TOKEN</code>{" "}
            (plus <code className="font-mono">VAULT_BRIDGE_AGENCY_TOKEN</code> for company logins) once the vault bridge is
            running.
          </p>
        </div>
      )}
    </div>
  );
}
