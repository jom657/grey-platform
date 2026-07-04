"use client";

// Single billing workspace: one view at a time behind a tab switcher, so the
// three lenses (revenue by type / Stripe roster / client migration) don't stack
// into one long, redundant scroll.

import { useState } from "react";
import { Layers, CreditCard, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { BillingByTypeSection } from "./BillingByTypeSection";
import { StripeAccountsTable } from "./StripeAccountsTable";
import { BillingClientsTable } from "./BillingClientsTable";
import type { StripeAccountRow } from "@/actions/stripe";
import type { ClientAccountWithProject } from "@/actions/clients";

type Tab = "type" | "stripe" | "clients";

const TABS: {
  id: Tab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  hint: string;
}[] = [
  {
    id: "type",
    label: "By type",
    icon: Layers,
    hint: "Revenue split into subscriptions, recurring invoices, and one-time fees.",
  },
  {
    id: "stripe",
    label: "Stripe accounts",
    icon: CreditCard,
    hint: "Every Stripe customer account-wide — link unlinked ones to a client.",
  },
  {
    id: "clients",
    label: "Clients",
    icon: Users,
    hint: "Every client account — Stripe-linked or not yet migrated.",
  },
];

export function BillingWorkspace({
  accounts,
  clients,
}: {
  accounts: StripeAccountRow[];
  clients: ClientAccountWithProject[];
}) {
  const [tab, setTab] = useState<Tab>("type");
  const active = TABS.find((t) => t.id === tab)!;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="inline-flex items-center rounded-xl border border-border/60 bg-card/50 p-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition-all",
                tab === t.id
                  ? "bg-primary/15 text-primary ring-1 ring-inset ring-primary/25"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <t.icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          ))}
        </div>
        <p className="text-[12px]" style={{ color: "var(--text-2, hsl(220 10% 56%))" }}>
          {active.hint}
        </p>
      </div>

      {tab === "type" && <BillingByTypeSection accounts={accounts} clients={clients} />}
      {tab === "stripe" && <StripeAccountsTable accounts={accounts} clients={clients} />}
      {tab === "clients" && <BillingClientsTable clients={clients} />}
    </div>
  );
}
