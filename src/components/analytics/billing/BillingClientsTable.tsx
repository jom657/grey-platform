"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { TableCard, DataTable, Th, Td } from "@/components/analytics/source-primitives";
import { BillingPill, fmtCents, fmtUnix } from "./billing-ui";
import type { ClientAccountWithProject } from "@/actions/clients";

type Seg = "active" | "stripe" | "not" | "all";

export function BillingClientsTable({ clients }: { clients: ClientAccountWithProject[] }) {
  const router = useRouter();
  const [seg, setSeg] = useState<Seg>("active");
  const [q, setQ] = useState("");

  const onStripe = useMemo(() => clients.filter((c) => c.stripeCustomerId), [clients]);
  // "Active" == has a live plan (MRR), matching the "Active subs" portfolio KPI.
  const active = useMemo(
    () => clients.filter((c) => c.liveBilling?.mrrCents != null),
    [clients]
  );
  const notMigrated = clients.length - onStripe.length;

  const rows = useMemo(() => {
    const base =
      seg === "active"
        ? active
        : seg === "stripe"
          ? onStripe
          : seg === "not"
            ? clients.filter((c) => !c.stripeCustomerId)
            : clients;
    const needle = q.trim().toLowerCase();
    const filtered = needle
      ? base.filter((c) => c.businessName.toLowerCase().includes(needle))
      : base;
    // Highest MRR first, then biggest past-due, then name.
    return [...filtered].sort((a, b) => {
      const am = a.liveBilling?.mrrCents ?? 0;
      const bm = b.liveBilling?.mrrCents ?? 0;
      if (bm !== am) return bm - am;
      const ap = a.liveBilling?.pastDueCents ?? 0;
      const bp = b.liveBilling?.pastDueCents ?? 0;
      if (bp !== ap) return bp - ap;
      return a.businessName.localeCompare(b.businessName);
    });
  }, [seg, q, clients, onStripe, active]);

  const segs: { id: Seg; label: string; count: number }[] = [
    { id: "active", label: "Active", count: active.length },
    { id: "stripe", label: "On Stripe", count: onStripe.length },
    { id: "not", label: "Not migrated", count: notMigrated },
    { id: "all", label: "All", count: clients.length },
  ];

  const go = (id: string) => router.push(`/analytics/billing?client=${id}`);

  return (
    <TableCard
      title="Clients"
      subtitle={`${active.length} active · ${onStripe.length} on Stripe · ${notMigrated} not yet migrated`}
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
        </div>
      }
      maxHeight={560}
    >
      <DataTable>
        <thead>
          <tr>
            <Th width="34%">Client</Th>
            <Th>Status</Th>
            <Th align="right">MRR</Th>
            <Th align="right">Past due</Th>
            <Th align="right">Next invoice</Th>
            <Th align="right">Last payment</Th>
            <Th width="1%" />
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const live = c.liveBilling;
            const migrated = !!c.stripeCustomerId;
            return (
              <tr
                key={c.id}
                onClick={() => go(c.id)}
                className="cursor-pointer transition-colors hover:bg-[color-mix(in_oklab,var(--accent, #64748B)_5%,transparent)]"
              >
                <Td>
                  <div className="flex flex-col">
                    <span style={{ color: "var(--text-0, currentColor)", fontWeight: 500 }}>
                      {c.businessName}
                    </span>
                    {c.contactEmail && (
                      <span
                        className="truncate text-[11.5px]"
                        style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                        title={c.contactEmail}
                      >
                        {c.contactEmail}
                      </span>
                    )}
                  </div>
                </Td>
                <Td>
                  {migrated ? (
                    <BillingPill status={live?.status ?? "LAPSED"} />
                  ) : (
                    <BillingPill status="NOT_ON_STRIPE" />
                  )}
                </Td>
                <Td align="right" mono>
                  {live?.mrrCents != null ? `${fmtCents(live.mrrCents)}/mo` : "—"}
                </Td>
                <Td align="right" mono>
                  {live && live.pastDueCents > 0 ? (
                    <span style={{ color: "var(--neg, #f87171)" }}>{fmtCents(live.pastDueCents)}</span>
                  ) : (
                    "—"
                  )}
                </Td>
                <Td align="right" mono>
                  {fmtUnix(live?.nextInvoiceAt)}
                </Td>
                <Td align="right" mono>
                  {live?.lastPaymentAt ? fmtUnix(live.lastPaymentAt) : "—"}
                </Td>
                <Td>
                  <span
                    className="inline-flex items-center gap-1 text-[11.5px] whitespace-nowrap"
                    style={{ color: migrated ? "var(--text-3, hsl(220 10% 40%))" : "var(--accent, #64748B)" }}
                  >
                    {migrated ? "View" : "Send invoice"}
                    <ArrowRight className="h-3 w-3" />
                  </span>
                </Td>
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <Td>
                <span className="text-[12.5px]" style={{ color: "var(--text-3, hsl(220 10% 40%))" }}>
                  No clients match.
                </span>
              </Td>
            </tr>
          )}
        </tbody>
      </DataTable>
    </TableCard>
  );
}
