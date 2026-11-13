import { Wallet } from "lucide-react";
import { CompanyOnlyPage } from "@/components/shared/CompanyOnlyPage";
import { scopeIsWhiteLabel } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { requireAdmin } from "@/lib/agents/auth";
import { isStripeConfigured } from "@/lib/stripe/client";
import {
  getBillingPortfolio,
  getClientBillingDetail,
  listStripeAccounts,
} from "@/actions/stripe";
import { listClientAccounts } from "@/actions/clients";
import { BillingKpis } from "@/components/analytics/billing/BillingKpis";
import { BillingWorkspace } from "@/components/analytics/billing/BillingWorkspace";
import { ClientBillingDetailPanel } from "@/components/analytics/billing/ClientBillingDetail";

export const dynamic = "force-dynamic";

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ client?: string }>;
}) {
  await requireAdmin();
  if (await scopeIsWhiteLabel(await getAgencyScope())) return <CompanyOnlyPage />;
  const { client } = await searchParams;

  if (!isStripeConfigured()) {
    return (
      <div className="analytics-stage mx-auto w-full max-w-[1240px] px-4 sm:px-6 py-8">
        <Header />
        <div
          className="mt-6 rounded-[10px] border border-border/60 bg-card/40 px-5 py-6 text-[13px]"
          style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
        >
          Stripe is not configured. Set <code>STRIPE_SECRET_KEY</code> to enable live billing.
        </div>
      </div>
    );
  }

  // Drill-down view when a client is selected.
  if (client) {
    const view = await getClientBillingDetail(client);
    if (view) {
      return (
        <div className="mx-auto w-full max-w-[1240px] px-4 sm:px-6 py-8">
          <ClientBillingDetailPanel view={view} />
        </div>
      );
    }
  }

  const [portfolio, clients, stripeAccounts] = await Promise.all([
    getBillingPortfolio(),
    listClientAccounts(),
    listStripeAccounts(),
  ]);

  return (
    <div className="analytics-stage mx-auto w-full max-w-[1240px] px-4 sm:px-6 py-8 space-y-7">
      <Header />
      <BillingKpis p={portfolio} />
      <BillingWorkspace accounts={stripeAccounts} clients={clients} />
    </div>
  );
}

function Header() {
  return (
    <div className="space-y-1.5">
      <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
        <Wallet className="h-3.5 w-3.5" />
        Financials
      </p>
      <h1
        className="text-[28px] font-bold tracking-tight leading-none"
        style={{ color: "var(--text-0, currentColor)" }}
      >
        Billing
      </h1>
      <p className="text-[13px]" style={{ color: "var(--text-2, hsl(220 10% 56%))" }}>
        Company revenue, past-due, and per-client billing — admin only.
      </p>
    </div>
  );
}
