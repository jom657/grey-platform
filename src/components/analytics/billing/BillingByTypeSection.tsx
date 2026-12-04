"use client";

// Revenue grouped by billing shape (Subscription / Recurring invoice /
// One-time). Payment data comes from Stripe; business name, service type, and
// active status come from the linked MagnetOS client record — the fields Stripe
// can't provide, so no fuzzy name-matching or inference on those.

import { useMemo } from "react";
import Link from "next/link";
import { Repeat, CalendarClock, Receipt, Download } from "lucide-react";
import { DataTable, Th, Td } from "@/components/analytics/source-primitives";
import { fmtCents, fmtUnix } from "./billing-ui";
import type { StripeAccountRow } from "@/actions/stripe";
import type { ClientAccountWithProject } from "@/actions/clients";

type GroupId = "subscription" | "recurring_invoice" | "one_time";

const GROUPS: { id: GroupId; label: string; icon: typeof Repeat; blurb: string }[] = [
  { id: "subscription", label: "Subscriptions", icon: Repeat, blurb: "auto-billed Stripe subscriptions" },
  { id: "recurring_invoice", label: "Recurring invoices", icon: CalendarClock, blurb: "paying on a cadence, no subscription" },
  { id: "one_time", label: "One-time / project", icon: Receipt, blurb: "single project fees" },
];

function cadenceLabel(days: number | null): string {
  if (days == null) return "";
  if (days >= 5 && days <= 9) return "weekly";
  if (days >= 12 && days <= 16) return "bi-weekly";
  if (days >= 26 && days <= 32) return "monthly";
  if (days >= 58 && days <= 64) return "every 2mo";
  return `~${days}d`;
}

function amountLabel(a: StripeAccountRow): string {
  if (a.billingType === "subscription") {
    return a.mrrCents != null ? `${fmtCents(a.mrrCents)}/mo` : "—";
  }
  const amt = a.typicalAmountCents != null ? fmtCents(a.typicalAmountCents) : "—";
  if (a.billingType === "recurring_invoice") {
    const cad = cadenceLabel(a.cadenceDays);
    return cad ? `${amt} · ${cad}` : amt;
  }
  return amt; // one_time
}

const TYPE_CSV_LABEL: Record<GroupId, string> = {
  subscription: "Subscription",
  recurring_invoice: "Recurring invoice",
  one_time: "One-time",
};

/** unix seconds -> YYYY-MM-DD (locale-independent, comma-free for CSV). */
function isoDate(secs: number): string {
  return new Date(secs * 1000).toISOString().slice(0, 10);
}

/** RFC-4180 field escaping: quote when the value has a comma/quote/newline. */
function csvCell(v: string | number | null | undefined): string {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function amountUsd(cents: number | null | undefined): string {
  return cents == null ? "" : (cents / 100).toFixed(2);
}

export function BillingByTypeSection({
  accounts,
  clients,
}: {
  accounts: StripeAccountRow[];
  clients: ClientAccountWithProject[];
}) {
  const clientByCustomer = useMemo(() => {
    const m = new Map<string, ClientAccountWithProject>();
    for (const c of clients) if (c.stripeCustomerId) m.set(c.stripeCustomerId, c);
    return m;
  }, [clients]);

  const grouped = useMemo(() => {
    const g: Record<GroupId, StripeAccountRow[]> = {
      subscription: [],
      recurring_invoice: [],
      one_time: [],
    };
    for (const a of accounts) {
      if (a.billingType === "none") continue;
      g[a.billingType].push(a);
    }
    const amt = (a: StripeAccountRow) =>
      a.billingType === "subscription" ? a.mrrCents ?? 0 : a.typicalAmountCents ?? 0;
    for (const id of Object.keys(g) as GroupId[]) {
      g[id].sort((a, b) => amt(b) - amt(a));
    }
    return g;
  }, [accounts]);

  const groupTotal = (rows: StripeAccountRow[], id: GroupId) =>
    rows.reduce(
      (s, a) => s + (id === "subscription" ? a.mrrCents ?? 0 : a.typicalAmountCents ?? 0),
      0
    );

  const totalCount =
    grouped.subscription.length +
    grouped.recurring_invoice.length +
    grouped.one_time.length;

  function exportCsv() {
    const header = [
      "Type",
      "Business Name",
      "Contact Name",
      "Email",
      "Service",
      "Amount (USD)",
      "Cadence",
      "Payments",
      "Payment Dates",
      "Status",
      "Stripe Customer ID",
    ];
    const lines = [header.map(csvCell).join(",")];

    for (const { id } of GROUPS) {
      for (const a of grouped[id]) {
        const client = clientByCustomer.get(a.customerId);
        const amountCents = id === "subscription" ? a.mrrCents : a.typicalAmountCents;
        const status = !client ? "Unlinked" : client.status === "ACTIVE" ? "Active" : "Archived";
        lines.push(
          [
            TYPE_CSV_LABEL[id],
            client?.businessName ?? a.name ?? "",
            client?.contactName ?? "",
            client?.contactEmail ?? a.email ?? "",
            client ? [...new Set(client.servicePlans.map((p) => p.code))].join(" ") : "",
            amountUsd(amountCents),
            id === "recurring_invoice" ? cadenceLabel(a.cadenceDays) : "",
            String(a.paymentCount),
            a.paymentDates.map(isoDate).join("; "),
            status,
            a.customerId,
          ]
            .map(csvCell)
            .join(",")
        );
      }
    }

    const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 10);
    const link = document.createElement("a");
    link.href = url;
    link.download = `billing-by-type-${stamp}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12px]" style={{ color: "var(--text-3, hsl(220 10% 40%))" }}>
          {totalCount} paying {totalCount === 1 ? "account" : "accounts"} across 3 billing types
        </p>
        <button
          type="button"
          onClick={exportCsv}
          disabled={totalCount === 0}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/60 bg-card/50 px-3 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
        >
          <Download className="h-3.5 w-3.5" /> Export CSV
        </button>
      </div>

      {GROUPS.map(({ id, label, icon: Icon, blurb }) => {
        const rows = grouped[id];
        if (rows.length === 0) return null;
        const total = groupTotal(rows, id);
        const totalLabel =
          id === "subscription"
            ? `${fmtCents(total)}/mo`
            : id === "recurring_invoice"
              ? `${fmtCents(total)}/cycle`
              : `${fmtCents(total)} total`;

        return (
          <div
            key={id}
            className="overflow-hidden rounded-[10px] border border-border/60 bg-card/40"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border/60 px-4 py-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px]"
                  style={{
                    background: "color-mix(in oklab, var(--accent, #64748B) 14%, transparent)",
                    color: "var(--accent, #64748B)",
                  }}
                >
                  <Icon className="h-[15px] w-[15px]" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold" style={{ color: "var(--text-0, currentColor)" }}>
                    {label}
                    <span className="ml-1.5 text-[12px] font-normal text-muted-foreground tabular-nums">
                      {rows.length}
                    </span>
                  </p>
                  <p className="text-[11px] text-muted-foreground">{blurb}</p>
                </div>
              </div>
              <span
                className="shrink-0 text-[13px] font-semibold tabular-nums"
                style={{ color: "var(--c-organic, #36d399)" }}
              >
                {totalLabel}
              </span>
            </div>

            <DataTable>
              <thead>
                <tr>
                  <Th width="30%">Business</Th>
                  <Th>Service</Th>
                  <Th align="right">Amount</Th>
                  <Th align="right">Payments</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const client = clientByCustomer.get(a.customerId);
                  const business = client?.businessName ?? a.name ?? a.email ?? a.customerId;
                  const codes = client
                    ? [...new Set(client.servicePlans.map((p) => p.code))]
                    : [];
                  const datesTitle = a.paymentDates
                    .slice()
                    .reverse()
                    .map((d) => fmtUnix(d))
                    .join(", ");
                  return (
                    <tr key={a.customerId}>
                      <Td>
                        <div className="flex flex-col">
                          {client ? (
                            <Link
                              href={`/analytics/billing?client=${client.id}`}
                              className="font-medium text-primary hover:underline"
                            >
                              {business}
                            </Link>
                          ) : (
                            <span style={{ color: "var(--text-0, currentColor)", fontWeight: 500 }}>
                              {business}
                            </span>
                          )}
                          {client?.contactName && (
                            <span className="text-[11.5px]" style={{ color: "var(--text-3, hsl(220 10% 40%))" }}>
                              {client.contactName}
                            </span>
                          )}
                        </div>
                      </Td>
                      <Td>
                        {codes.length > 0 ? (
                          <span className="flex flex-wrap gap-1">
                            {codes.map((code) => (
                              <span
                                key={code}
                                className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary ring-1 ring-inset ring-primary/20"
                              >
                                {code}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="text-[11.5px]" style={{ color: "var(--text-3, hsl(220 10% 40%))" }}>
                            —
                          </span>
                        )}
                      </Td>
                      <Td align="right" mono>
                        {amountLabel(a)}
                      </Td>
                      <Td align="right" mono>
                        <span title={datesTitle || undefined} className="cursor-default">
                          {a.paymentCount}
                          {a.lastPaymentAt && (
                            <span className="text-muted-foreground/60">
                              {" "}· {fmtUnix(a.lastPaymentAt)}
                            </span>
                          )}
                        </span>
                      </Td>
                      <Td>
                        <StatusBadge client={client} />
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </div>
        );
      })}
    </div>
  );
}

function StatusBadge({ client }: { client: ClientAccountWithProject | undefined }) {
  if (!client) {
    return (
      <span
        className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide"
        style={{
          background: "color-mix(in oklab, var(--warn, #fbbf24) 15%, transparent)",
          color: "var(--warn, #fbbf24)",
        }}
      >
        Unlinked
      </span>
    );
  }
  const active = client.status === "ACTIVE";
  return (
    <span
      className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide"
      style={
        active
          ? { background: "color-mix(in oklab, var(--c-organic, #36d399) 15%, transparent)", color: "var(--c-organic, #36d399)" }
          : { background: "color-mix(in oklab, var(--text-3, #5b6577) 18%, transparent)", color: "var(--text-3, hsl(220 10% 55%))" }
      }
    >
      {active ? "Active" : "Archived"}
    </span>
  );
}
