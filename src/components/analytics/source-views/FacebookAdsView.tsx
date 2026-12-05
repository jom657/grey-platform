"use client";

// Facebook Ads per-source view. Two states (driven by spend volume):
//
//   • Spend > 0 → Standard KPI grid + Daily Spend chart + per-account table.
//                  SourceHeader uses the default "Open in Facebook Ads" link.
//
//   • Spend = 0 → "No active spend" empty-state card + zero KPIs + Paused
//                  Campaigns table. SourceHeader gets a dynamic subtitle
//                  ("No active spend · N paused campaigns") and a primary
//                  "+ Resume campaign" CTA replacing the default link.
//
// Reference: design_handoff_magnetos_dashboard/sources.jsx FacebookAdsView.

import { Inbox, Plus, ChevronRight } from "lucide-react";
import { AreaSparkline } from "../charts";
import { SourceHeader } from "../SourceHeader";
import {
  ChartCard,
  TableCard,
  Chip,
  EmptyStateCard,
  SourceKpiCard,
  SectionTitle,
  DataTable,
  Th,
  Td,
  ProgressBar,
  StatusPill,
  fmtMoney,
  fmtNum,
  fmtPct,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { FbAdsSection as FbAdsData } from "@/lib/analytics/detailed-types";

export function FacebookAdsView({
  data,
  meta,
  scopeLabel,
  clientFacing = false,
}: {
  data: FbAdsData;
  meta: SourceMeta;
  scopeLabel?: string;
  /** The client's report link: no explanations, CTAs or re-run buttons. */
  clientFacing?: boolean;
}) {
  const sub = (text: string) => (clientFacing ? undefined : text);
  const s = data.summary;
  const p = data.priorSummary;
  const accent = "#5b8def";
  const noSpend = s.spend === 0;

  // Treat any account with `spend === 0` as "paused" for header + table
  // labeling. When the magnet schema starts surfacing a real campaign-level
  // paused state, swap this in.
  const pausedAccounts = data.perAccount.filter((a) => a.spend === 0);
  const pausedCount = noSpend ? pausedAccounts.length : 0;

  // Dynamic subtitle override — only fires in the paused state, so a real
  // account with spend gets the registry default ("Meta paid surface · …").
  const subtitleOverride = noSpend
    ? `No active spend · ${pausedCount} paused campaign${pausedCount === 1 ? "" : "s"}`
    : undefined;

  // Primary "+ Resume campaign" CTA replaces the default "Open in Facebook
  // Ads" link when nothing is spending — matches the reference's primary
  // button (red fill, white text).
  const rightOverride = noSpend ? (
    <button
      type="button"
      className="inline-flex items-center gap-1.5 rounded-lg px-3 h-9 text-[13px] font-semibold transition-colors"
      style={{
        background: "var(--primary, #F40300)",
        color: "#FFFFFF",
      }}
    >
      <Plus className="h-3.5 w-3.5" />
      Resume campaign
    </button>
  ) : undefined;

  return (
    <div className="space-y-5">
      <SourceHeader clientFacing={clientFacing}
        meta={meta}
        scopeLabel={scopeLabel}
        subtitle={subtitleOverride}
        right={rightOverride}
      />

      {noSpend && (
        <EmptyStateCard
          icon={Inbox}
          iconColor={accent}
          title="No active Facebook Ads spend"
          description={
            clientFacing
              ? "There was no Facebook Ads spend in this period."
              : pausedCount > 0
              ? `You have ${pausedCount} paused campaign${pausedCount === 1 ? "" : "s"} from earlier in the quarter. Resume any of them, or create a new campaign from a saved template.`
              : "No Facebook accounts reporting in this window. Connect an ad account on the client's Data sources to start surfacing data here."
          }
        />
      )}

      <SectionTitle
        title="Headline metrics"
        subtitle={sub("vs equal-length prior period")}
      />

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-3 xl:grid-cols-6">
        <SourceKpiCard
          label="Spend"
          value={fmtMoney(s.spend)}
          context={noSpend ? "No activity" : p ? `vs ${fmtMoney(p.spend)} prior` : undefined}
          current={s.spend}
          prior={p?.spend ?? 0}
        />
        <SourceKpiCard
          // Reach is the largest day's unique reach per account (a lower bound).
          label="Reach (approx.)"
          value={fmtNum(s.reach)}
          context={noSpend ? "—" : p ? `vs ${fmtNum(p.reach)} prior` : undefined}
          current={s.reach}
          prior={p?.reach ?? 0}
        />
        <SourceKpiCard
          label="Impressions"
          value={fmtNum(s.impressions)}
          context={noSpend ? "—" : p ? `vs ${fmtNum(p.impressions)} prior` : undefined}
          current={s.impressions}
          prior={p?.impressions ?? 0}
        />
        <SourceKpiCard
          label="Link clicks"
          value={fmtNum(s.clicks)}
          context={noSpend ? "—" : p ? `vs ${fmtNum(p.clicks)} prior` : undefined}
          current={s.clicks}
          prior={p?.clicks ?? 0}
        />
        <SourceKpiCard
          label="Leads"
          value={fmtNum(s.leads)}
          context={noSpend ? "—" : p ? `vs ${fmtNum(p.leads)} prior` : undefined}
          current={s.leads}
          prior={p?.leads ?? 0}
        />
        <SourceKpiCard
          label="CPL"
          value={s.cost_per_lead > 0 ? fmtMoney(s.cost_per_lead) : "—"}
          context={
            noSpend
              ? "—"
              : p && p.cost_per_lead > 0
                ? `vs ${fmtMoney(p.cost_per_lead)} prior`
                : undefined
          }
          current={s.cost_per_lead}
          prior={p?.cost_per_lead ?? 0}
          invertDelta
        />
      </div>

      {!noSpend && data.daily.length > 0 && (
        <ChartCard
          title="Daily spend"
          subtitle="Spend by day · all accounts"
          right={
            <span
              className="text-[13px] font-semibold tabular-nums"
              style={{ color: "var(--text-0, currentColor)" }}
            >
              Total {fmtMoney(s.spend)}
            </span>
          }
        >
          <AreaSparkline
            buckets={data.daily.map((d) => ({ date: d.date, value: d.spend }))}
            format="money"
            label="fb-daily-spend"
            height={260}
          />
        </ChartCard>
      )}

      {/* ─────── Paused campaigns table (paused state) ─────── */}
      {noSpend ? (
        <TableCard
          title="Paused campaigns"
          right={
            <Chip>
              {pausedCount} campaign{pausedCount === 1 ? "" : "s"}
            </Chip>
          }
        >
          <DataTable>
            <thead>
              <tr>
                <Th width="50%">Campaign</Th>
                <Th>Last run</Th>
                <Th>Budget</Th>
                <Th>Status</Th>
                {!clientFacing && <Th width="9%" align="right"></Th>}
              </tr>
            </thead>
            <tbody>
              {pausedAccounts.length === 0 ? (
                <tr>
                  <Td>
                    <span
                      className="text-[12.5px]"
                      style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                    >
                      No accounts reporting.
                    </span>
                  </Td>
                </tr>
              ) : (
                pausedAccounts.map((a) => (
                  <tr key={a.account_id}>
                    <Td>
                      <span
                        style={{
                          color: "var(--text-0, currentColor)",
                          fontWeight: 500,
                        }}
                      >
                        {a.account_name ?? a.account_id}
                      </span>
                    </Td>
                    <Td>
                      <span
                        className="text-[12px]"
                        style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                      >
                        —
                      </span>
                    </Td>
                    <Td mono>
                      <span style={{ color: "var(--text-1, currentColor)" }}>
                        —
                      </span>
                    </Td>
                    <Td>
                      <span className="pill pill-neutral">
                        <span
                          className="inline-block h-1.5 w-1.5 rounded-full"
                          style={{ background: "currentColor" }}
                        />
                        paused
                      </span>
                    </Td>
                    {!clientFacing && (
                      <Td align="right">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded-md px-2 h-7 text-[11.5px] font-medium text-muted-foreground hover:text-foreground hover:bg-white/[0.04] transition-colors"
                        >
                          Resume
                          <ChevronRight className="h-3 w-3" />
                        </button>
                      </Td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
        </TableCard>
      ) : (
        <TableCard
          title="By account"
          right={
            <Chip>
              {data.perAccount.length} account
              {data.perAccount.length === 1 ? "" : "s"}
            </Chip>
          }
        >
          <DataTable>
            <thead>
              <tr>
                <Th width="44%">Account</Th>
                <Th>Status</Th>
                <Th align="right">Spend</Th>
                <Th align="right">Impressions</Th>
                <Th align="right">Leads</Th>
                <Th align="right">CTR</Th>
                <Th width="16%">Share</Th>
              </tr>
            </thead>
            <tbody>
              {data.perAccount.map((r) => {
                const maxSpend = Math.max(
                  ...data.perAccount.map((a) => a.spend),
                  1
                );
                const status = r.spend > 0 ? "active" : "paused";
                return (
                  <tr key={r.account_id}>
                    <Td>
                      <div className="flex flex-col min-w-0">
                        <span
                          style={{
                            color: "var(--text-0, currentColor)",
                            fontWeight: 500,
                          }}
                        >
                          {r.account_name ?? r.account_id}
                        </span>
                        {r.business_manager && (
                          <span
                            className="text-[11px]"
                            style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                          >
                            {r.business_manager}
                          </span>
                        )}
                      </div>
                    </Td>
                    <Td>
                      <StatusPill status={status} />
                    </Td>
                    <Td align="right" mono>
                      {fmtMoney(r.spend)}
                    </Td>
                    <Td align="right" mono>
                      {fmtNum(r.impressions)}
                    </Td>
                    <Td align="right" mono>
                      {fmtNum(r.leads)}
                    </Td>
                    <Td align="right" mono>
                      {fmtPct(r.ctr, 2)}
                    </Td>
                    <Td>
                      <ProgressBar
                        value={r.spend}
                        max={maxSpend}
                        color={accent}
                      />
                    </Td>
                  </tr>
                );
              })}
              {data.perAccount.length === 0 && (
                <tr>
                  <Td>
                    <span
                      className="text-[12.5px]"
                      style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                    >
                      No accounts reporting.
                    </span>
                  </Td>
                </tr>
              )}
            </tbody>
          </DataTable>
        </TableCard>
      )}
    </div>
  );
}
