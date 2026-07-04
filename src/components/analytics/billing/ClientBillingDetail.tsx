"use client";

import Link from "next/link";
import { ArrowLeft, ExternalLink, Receipt } from "lucide-react";
import {
  SourceKpiCard,
  TableCard,
  DataTable,
  Th,
  Td,
  EmptyStateCard,
} from "@/components/analytics/source-primitives";
import { BillingPill, fmtCents, fmtUnix } from "./billing-ui";
import { SendInvoiceModal } from "./SendInvoiceModal";
import type { ClientBillingView } from "@/actions/stripe";

function invoiceStatus(s: string): string {
  return s === "paid" ? "PAID" : s === "open" ? "PENDING" : "CANCELED";
}

export function ClientBillingDetailPanel({ view }: { view: ClientBillingView }) {
  const { account, detail } = view;
  const stripeCustomerUrl = account.stripeCustomerId
    ? `https://dashboard.stripe.com/customers/${account.stripeCustomerId}`
    : null;

  // Roll the subscription MRR + open invoice balance into headline numbers.
  const mrrCents = detail?.subscriptions.reduce((a, s) => a + s.mrrCents, 0) ?? 0;
  const activeSub = detail?.subscriptions.find((s) => s.status === "active" || s.status === "trialing");
  const pastDueCents =
    detail?.invoices
      .filter((i) => i.status === "open")
      .reduce((a, i) => a + (i.amountDueCents - i.amountPaidCents), 0) ?? 0;
  const lastPaid = detail?.invoices.find((i) => i.status === "paid");
  const liveStatus = detail
    ? pastDueCents > 0
      ? "PAST_DUE"
      : activeSub
        ? "PAYING"
        : "LAPSED"
    : null;

  return (
    <div className="analytics-stage space-y-6">
      <Link
        href="/analytics/billing"
        className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-primary transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> All billing
      </Link>

      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3.5 min-w-0">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[13px]"
            style={{
              background: "color-mix(in oklab, var(--accent, #18cfe3) 14%, transparent)",
              color: "var(--accent, #18cfe3)",
            }}
          >
            <Receipt className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1
                className="text-[24px] font-bold tracking-tight leading-none truncate"
                style={{ color: "var(--text-0, currentColor)" }}
              >
                {account.businessName}
              </h1>
              {liveStatus && <BillingPill status={liveStatus} />}
              {!account.stripeCustomerId && <BillingPill status="NOT_ON_STRIPE" />}
            </div>
            <p className="mt-1.5 text-[12.5px]" style={{ color: "var(--text-3, hsl(220 10% 40%))" }}>
              {account.contactEmail ?? "No contact email"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {stripeCustomerUrl && (
            <a
              href={stripeCustomerUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-card/50 px-3 h-9 text-[12.5px] hover:bg-muted/40 transition-colors"
            >
              Open in Stripe <ExternalLink className="h-3.5 w-3.5 opacity-70" />
            </a>
          )}
          <SendInvoiceModal clientAccountId={account.id} clientName={account.businessName} />
        </div>
      </div>

      {!account.stripeCustomerId ? (
        <EmptyStateCard
          icon={Receipt}
          iconColor="var(--accent, #18cfe3)"
          title="Not on Stripe yet"
          description="This client is still billed the old way. Send their first invoice to create a Stripe customer and start tracking billing here automatically."
        />
      ) : !detail ? (
        <EmptyStateCard
          icon={Receipt}
          iconColor="var(--text-3, #5b6577)"
          title="No billing data"
          description="This client is linked to Stripe but has no subscriptions or invoices yet."
        />
      ) : (
        <>
          {/* KPIs */}
          <div className="grid gap-3.5 grid-cols-2 lg:grid-cols-4">
            <SourceKpiCard label="MRR" value={mrrCents > 0 ? `${fmtCents(mrrCents)}/mo` : "—"} context="recurring revenue" />
            <SourceKpiCard
              label="Past due"
              value={pastDueCents > 0 ? fmtCents(pastDueCents) : "—"}
              context="open overdue balance"
              valueColor={pastDueCents > 0 ? "var(--neg, #f87171)" : undefined}
            />
            <SourceKpiCard
              label="Last payment"
              value={lastPaid ? fmtCents(lastPaid.amountPaidCents) : "—"}
              context={lastPaid ? fmtUnix(lastPaid.created) : "no payments yet"}
            />
            <SourceKpiCard
              label="Next invoice"
              value={activeSub?.currentPeriodEnd ? fmtUnix(activeSub.currentPeriodEnd) : "—"}
              context={activeSub ? "renews automatically" : "no active plan"}
            />
          </div>

          <div className="grid gap-3.5 lg:grid-cols-2">
            {/* Subscriptions */}
            <TableCard title="Subscriptions" subtitle={`${detail.subscriptions.length} total`} maxHeight={null}>
              <DataTable>
                <thead>
                  <tr>
                    <Th>Status</Th>
                    <Th align="right">MRR</Th>
                    <Th align="right">Renews</Th>
                  </tr>
                </thead>
                <tbody>
                  {detail.subscriptions.map((s, i) => (
                    <tr key={i}>
                      <Td>
                        <span className="capitalize" style={{ color: "var(--text-0, currentColor)" }}>
                          {s.status}
                        </span>
                      </Td>
                      <Td align="right" mono>
                        {fmtCents(s.mrrCents)}/mo
                      </Td>
                      <Td align="right" mono>
                        {fmtUnix(s.currentPeriodEnd)}
                      </Td>
                    </tr>
                  ))}
                  {detail.subscriptions.length === 0 && (
                    <tr>
                      <Td>
                        <span className="text-[12.5px]" style={{ color: "var(--text-3, hsl(220 10% 40%))" }}>
                          No subscriptions.
                        </span>
                      </Td>
                    </tr>
                  )}
                </tbody>
              </DataTable>
            </TableCard>

            {/* Invoices */}
            <TableCard title="Invoices" subtitle={`${detail.invoices.length} total`} maxHeight={420}>
              <DataTable>
                <thead>
                  <tr>
                    <Th>Invoice</Th>
                    <Th>Status</Th>
                    <Th align="right">Amount</Th>
                    <Th align="right">Date</Th>
                    <Th width="1%" />
                  </tr>
                </thead>
                <tbody>
                  {detail.invoices.map((inv) => (
                    <tr key={inv.id}>
                      <Td>
                        <span style={{ color: "var(--text-1, hsl(220 14% 78%))" }}>
                          {inv.number ?? inv.id}
                        </span>
                      </Td>
                      <Td>
                        <BillingPill status={invoiceStatus(inv.status)} />
                      </Td>
                      <Td align="right" mono>
                        {fmtCents(inv.amountDueCents)}
                      </Td>
                      <Td align="right" mono>
                        {fmtUnix(inv.created)}
                      </Td>
                      <Td>
                        {inv.hostedInvoiceUrl && (
                          <a
                            href={inv.hostedInvoiceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-primary hover:underline text-[11.5px] whitespace-nowrap"
                          >
                            View
                          </a>
                        )}
                      </Td>
                    </tr>
                  ))}
                  {detail.invoices.length === 0 && (
                    <tr>
                      <Td>
                        <span className="text-[12.5px]" style={{ color: "var(--text-3, hsl(220 10% 40%))" }}>
                          No invoices.
                        </span>
                      </Td>
                    </tr>
                  )}
                </tbody>
              </DataTable>
            </TableCard>
          </div>
        </>
      )}
    </div>
  );
}
