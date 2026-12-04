"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, ExternalLink, Link2Off } from "lucide-react";
import { cn } from "@/lib/utils";
import { TableCard, DataTable, Th, Td } from "@/components/analytics/source-primitives";
import { BillingPill, fmtCents, fmtUnix } from "./billing-ui";
import { LinkClientPicker, type ClientPickOption } from "./LinkClientPicker";
import type { StripeAccountRow } from "@/actions/stripe";
import type { ClientAccountWithProject } from "@/actions/clients";

// Status is a clean partition (every account is exactly one) so the segment
// counts always sum to the total. Linkage is a separate, orthogonal toggle.
type Seg = "paying" | "pastdue" | "inactive" | "all";

/** Stripe-side roster: every Stripe customer account-wide, with linkage. Unlike
 *  BillingClientsTable (client → Stripe), this lists Stripe → client, so active
 *  customers not linked to any client are visible. */
export function StripeAccountsTable({
  accounts,
  clients,
}: {
  accounts: StripeAccountRow[];
  clients: ClientAccountWithProject[];
}) {
  const [seg, setSeg] = useState<Seg>("paying");
  const [unlinkedOnly, setUnlinkedOnly] = useState(false);
  const [q, setQ] = useState("");

  // Options for the "Link client" picker on unlinked rows.
  const clientOptions: ClientPickOption[] = useMemo(
    () =>
      [...clients]
        .sort((a, b) => a.businessName.localeCompare(b.businessName))
        .map((c) => ({
          id: c.id,
          businessName: c.businessName,
          contactEmail: c.contactEmail,
          alreadyLinked: !!c.stripeCustomerId,
        })),
    [clients]
  );

  const inStatus = (a: StripeAccountRow, s: Seg) =>
    s === "all"
      ? true
      : s === "paying"
        ? a.status === "PAYING"
        : s === "pastdue"
          ? a.status === "PAST_DUE"
          : a.status === "LAPSED" || a.status === "CANCELED"; // "inactive"

  // Status partition — every account counts once, so these sum to All.
  const counts = useMemo(() => {
    const c = { paying: 0, pastdue: 0, inactive: 0, all: accounts.length };
    for (const a of accounts) {
      if (a.status === "PAYING") c.paying++;
      else if (a.status === "PAST_DUE") c.pastdue++;
      else c.inactive++;
    }
    return c;
  }, [accounts]);

  const unlinkedCount = useMemo(
    () => accounts.filter((a) => !a.linkedClient).length,
    [accounts]
  );

  const rows = useMemo(() => {
    let base = accounts.filter((a) => inStatus(a, seg));
    if (unlinkedOnly) base = base.filter((a) => !a.linkedClient);
    const needle = q.trim().toLowerCase();
    const filtered = needle
      ? base.filter(
          (a) =>
            (a.name ?? "").toLowerCase().includes(needle) ||
            (a.email ?? "").toLowerCase().includes(needle) ||
            (a.linkedClient?.businessName ?? "").toLowerCase().includes(needle)
        )
      : base;
    // Highest MRR first, then biggest past-due, then name.
    return [...filtered].sort((a, b) => {
      const am = a.mrrCents ?? 0;
      const bm = b.mrrCents ?? 0;
      if (bm !== am) return bm - am;
      if (b.pastDueCents !== a.pastDueCents) return b.pastDueCents - a.pastDueCents;
      const an = a.name ?? a.email ?? a.customerId;
      const bn = b.name ?? b.email ?? b.customerId;
      return an.localeCompare(bn);
    });
  }, [seg, unlinkedOnly, q, accounts]);

  const segs: { id: Seg; label: string; count: number }[] = [
    { id: "paying", label: "Paying", count: counts.paying },
    { id: "pastdue", label: "Past due", count: counts.pastdue },
    { id: "inactive", label: "Inactive", count: counts.inactive },
    { id: "all", label: "All", count: counts.all },
  ];

  const stripeUrl = (id: string) => `https://dashboard.stripe.com/customers/${id}`;

  return (
    <TableCard
      title="Stripe accounts"
      subtitle={`${counts.paying} paying · ${counts.pastdue} past due · ${counts.inactive} inactive — of ${counts.all} Stripe customers`}
      right={
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground/70 pointer-events-none" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search…"
              className="w-[150px] rounded-lg border border-border/60 bg-card/50 pl-8 pr-2.5 h-8 text-[12px] outline-none focus:border-primary/50 focus:w-[190px] transition-all"
            />
          </div>
          {/* Billing status — a partition (counts sum to All). */}
          <div className="inline-flex items-center rounded-lg border border-border/60 bg-card/50 p-0.5">
            {segs.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSeg(s.id)}
                className={cn(
                  "rounded-md px-2 h-7 text-[11.5px] font-medium tabular-nums transition-all",
                  seg === s.id
                    ? "bg-primary/15 text-primary ring-1 ring-inset ring-primary/25"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {s.label}
                <span className="ml-1 text-muted-foreground/60">{s.count}</span>
              </button>
            ))}
          </div>
          {/* Linkage — an orthogonal filter, applied on top of status. */}
          <button
            type="button"
            onClick={() => setUnlinkedOnly((v) => !v)}
            title="Show only Stripe accounts not linked to a client"
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium tabular-nums transition-all",
              unlinkedOnly
                ? "border-transparent bg-amber-500/15 text-amber-400 ring-1 ring-inset ring-amber-500/30"
                : "border-border/60 bg-card/50 text-muted-foreground hover:text-foreground"
            )}
          >
            <Link2Off className="h-3.5 w-3.5" /> Unlinked only
            <span className={cn(!unlinkedOnly && "text-muted-foreground/60")}>
              {unlinkedCount}
            </span>
          </button>
        </div>
      }
      maxHeight={560}
    >
      <DataTable>
        <thead>
          <tr>
            <Th width="32%">Account</Th>
            <Th>Status</Th>
            <Th align="right">MRR</Th>
            <Th align="right">Past due</Th>
            <Th align="right">Last paid</Th>
            <Th>Linked client</Th>
            <Th width="1%" />
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr
              key={a.customerId}
              className="transition-colors hover:bg-[color-mix(in_oklab,var(--accent, #64748B)_5%,transparent)]"
            >
              <Td>
                <div className="flex flex-col">
                  <span style={{ color: "var(--text-0, currentColor)", fontWeight: 500 }}>
                    {a.name ?? a.email ?? a.customerId}
                  </span>
                  {a.email && a.name && (
                    <span
                      className="truncate text-[11.5px]"
                      style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                      title={a.email}
                    >
                      {a.email}
                    </span>
                  )}
                </div>
              </Td>
              <Td>
                <BillingPill status={a.status} />
              </Td>
              <Td align="right" mono>
                {a.mrrCents != null ? `${fmtCents(a.mrrCents)}/mo` : "—"}
              </Td>
              <Td align="right" mono>
                {a.pastDueCents > 0 ? (
                  <span style={{ color: "var(--neg, #f87171)" }}>{fmtCents(a.pastDueCents)}</span>
                ) : (
                  "—"
                )}
              </Td>
              <Td align="right" mono>
                {a.lastPaymentAt ? fmtUnix(a.lastPaymentAt) : "—"}
              </Td>
              <Td>
                {a.linkedClient ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Link
                      href={`/analytics/billing?client=${a.linkedClient.id}`}
                      className="text-primary hover:underline"
                    >
                      {a.linkedClient.businessName}
                    </Link>
                    <LinkClientPicker
                      stripeCustomerId={a.customerId}
                      clients={clientOptions}
                      currentClientId={a.linkedClient.id}
                    />
                  </span>
                ) : (
                  <LinkClientPicker
                    stripeCustomerId={a.customerId}
                    clients={clientOptions}
                  />
                )}
              </Td>
              <Td>
                <a
                  href={stripeUrl(a.customerId)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11.5px] whitespace-nowrap hover:text-primary"
                  style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                >
                  Stripe <ExternalLink className="h-3 w-3" />
                </a>
              </Td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <Td>
                <span className="text-[12.5px]" style={{ color: "var(--text-3, hsl(220 10% 40%))" }}>
                  No Stripe accounts match.
                </span>
              </Td>
            </tr>
          )}
        </tbody>
      </DataTable>
    </TableCard>
  );
}
