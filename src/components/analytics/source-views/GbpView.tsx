"use client";

// Google Business Profile per-source view. Layout:
//   1. Header (+ data-through line) and optional stale-sync warning
//   2. Headline KPIs (Messages / Bookings only when non-zero)
//   3. Daily views + actions chart
//   4. Search vs Maps / mobile vs desktop breakdowns
//   5. Per-client table (portfolio) and Search terms table (single client)

import { Hourglass, TriangleAlert, Unlink } from "lucide-react";
import { DualLineChart } from "../charts";
import { SourceHeader } from "../SourceHeader";
import {
  ChartCard,
  TableCard,
  BreakdownCard,
  SourceKpiCard,
  SectionTitle,
  EmptyStateCard,
  DataTable,
  DeltaPill,
  Th,
  Td,
  fmtNum,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type {
  GbpSection as GbpData,
  GbpTotals,
} from "@/lib/analytics/detailed-types";

/** Profile actions = calls + website clicks + directions (never messages/bookings). */
const actionsOf = (t: GbpTotals) => t.calls + t.websiteClicks + t.directions;

function fmtDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function GbpView({
  data,
  meta,
  scopeLabel,
  clientFacing = false,
}: {
  data: GbpData;
  meta: SourceMeta;
  scopeLabel?: string;
  /** The client's report link: no explanations, CTAs or re-run buttons. */
  clientFacing?: boolean;
}) {
  const sub = (text: string) => (clientFacing ? undefined : text);
  const header = (
    <SourceHeader clientFacing={clientFacing}
      meta={meta}
      scopeLabel={scopeLabel}
      subtitle={
        [
          scopeLabel ? `${meta.subtitle} · ${scopeLabel}` : meta.subtitle,
          data.dataThrough ? `Data through ${fmtDate(data.dataThrough)}` : null,
        ]
          .filter(Boolean)
          .join(" · ")
      }
    />
  );

  const staleBanner =
    data.stale.length > 0 && !clientFacing ? (
      <div
        role="alert"
        className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-[12.5px] text-foreground/85"
      >
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
        <ul className="space-y-0.5">
          {data.stale.map((st) => (
            <li key={st.locationId}>
              GBP data stopped updating on {fmtDate(st.lastDate)} for{" "}
              <span className="font-medium">{st.businessName}</span>
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  if (!data.connected) {
    return (
      <div className="space-y-5">
        {header}
        <EmptyStateCard
          icon={Unlink}
          title="No Google Business Profiles linked"
          description={
            clientFacing
              ? "Your Google profile numbers will show here once it is connected."
              : "Add the client's GBP Location ID on the Clients page to start syncing views, calls and directions."
          }
        />
      </div>
    );
  }

  if (!data.hasData) {
    return (
      <div className="space-y-5">
        {header}
        {staleBanner}
        <EmptyStateCard
          icon={Hourglass}
          title={
            clientFacing
              ? "No profile numbers yet"
              : data.stale.length > 0
              ? "GBP data stopped updating"
              : "Waiting for the first GBP sync"
          }
          description={
            clientFacing
              ? "Views, calls and directions will show here once Google sends them."
              : data.stale.length > 0
              ? "No recent GBP data is available for this window. Check the warning above and the sync job."
              : "This profile is connected. Views, calls and directions will appear here after the next sync."
          }
        />
      </div>
    );
  }

  const s = data.summary.current;
  const p = data.summary.prior;
  const actions = actionsOf(s);

  return (
    <div className="space-y-5">
      {header}

      {staleBanner}

      <SectionTitle
        title="Headline metrics"
        subtitle={sub("vs equal-length prior period")}
      />

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-3 xl:grid-cols-4">
        <SourceKpiCard
          label="Profile views"
          value={fmtNum(s.views)}
          context={`vs ${fmtNum(p.views)} prior`}
          current={s.views}
          prior={p.views}
        />
        <SourceKpiCard
          label="Calls"
          value={fmtNum(s.calls)}
          context={`vs ${fmtNum(p.calls)} prior`}
          current={s.calls}
          prior={p.calls}
        />
        <SourceKpiCard
          label="Website clicks"
          value={fmtNum(s.websiteClicks)}
          context={`vs ${fmtNum(p.websiteClicks)} prior`}
          current={s.websiteClicks}
          prior={p.websiteClicks}
        />
        <SourceKpiCard
          label="Direction requests"
          value={fmtNum(s.directions)}
          context={`vs ${fmtNum(p.directions)} prior`}
          current={s.directions}
          prior={p.directions}
        />
        {s.conversations > 0 && (
          <SourceKpiCard
            label="Messages"
            value={fmtNum(s.conversations)}
            context={`vs ${fmtNum(p.conversations)} prior`}
            current={s.conversations}
            prior={p.conversations}
          />
        )}
        {s.bookings > 0 && (
          <SourceKpiCard
            label="Bookings"
            value={fmtNum(s.bookings)}
            context={`vs ${fmtNum(p.bookings)} prior`}
            current={s.bookings}
            prior={p.bookings}
          />
        )}
      </div>

      {data.daily.length > 0 && (
        <ChartCard
          title="Daily views & actions"
          subtitle="Actions = calls + website clicks + directions"
          right={
            <span className="text-[13px] font-semibold tabular-nums text-foreground">
              {fmtNum(actions)} actions
            </span>
          }
        >
          <DualLineChart
            data={data.daily.map((d) => ({
              date: d.date,
              a: d.views,
              b: d.actions,
            }))}
            aLabel="Views"
            bLabel="Actions"
            height={260}
          />
        </ChartCard>
      )}

      <SectionTitle
        title="Breakdowns"
        subtitle={sub("Where profile views come from")}
      />

      <div className="grid gap-3.5 grid-cols-1 sm:grid-cols-2">
        <BreakdownCard
          title="Search vs Maps"
          data={[
            { label: "Google Search", value: s.viewsSearch },
            { label: "Google Maps", value: s.viewsMaps },
          ]}
          color="#4285f4"
        />
        <BreakdownCard
          title="Mobile vs desktop"
          data={[
            { label: "Mobile", value: s.viewsMobile },
            { label: "Desktop", value: s.viewsDesktop },
          ]}
          color="var(--c-organic, #36d399)"
        />
      </div>

      {data.byClient.length > 1 && (
        <>
          <SectionTitle title="By client" subtitle={sub("Profile performance per client")} />
          <TableCard title="Clients" maxHeight={420}>
            <DataTable>
              <thead>
                <tr>
                  <Th>Client</Th>
                  <Th align="right">Views</Th>
                  <Th align="right">Calls</Th>
                  <Th align="right">Website</Th>
                  <Th align="right">Directions</Th>
                  <Th align="right">Actions</Th>
                </tr>
              </thead>
              <tbody>
                {data.byClient.map((c) => {
                  if (!c.hasData) {
                    return (
                      <tr key={c.clientId}>
                        <Td>{c.businessName}</Td>
                        <td
                          colSpan={5}
                          className="text-right text-muted-foreground"
                          style={{
                            padding: "14px 16px",
                            borderBottom:
                              "1px solid var(--line-faint, rgba(220, 226, 222, 0.04))",
                          }}
                        >
                          No data yet
                        </td>
                      </tr>
                    );
                  }
                  const a = actionsOf(c.current);
                  const pa = actionsOf(c.prior);
                  return (
                    <tr key={c.clientId}>
                      <Td>{c.businessName}</Td>
                      <Td align="right" mono>
                        {fmtNum(c.current.views)}
                      </Td>
                      <Td align="right" mono>
                        {fmtNum(c.current.calls)}
                      </Td>
                      <Td align="right" mono>
                        {fmtNum(c.current.websiteClicks)}
                      </Td>
                      <Td align="right" mono>
                        {fmtNum(c.current.directions)}
                      </Td>
                      <Td align="right">
                        <span className="inline-flex items-center justify-end gap-2">
                          <span className="tabular-nums">{fmtNum(a)}</span>
                          <DeltaPill current={a} prior={pa} />
                        </span>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </TableCard>
        </>
      )}

      {data.keywords && data.keywords.length > 0 && (
        <>
          <SectionTitle
            title="Search terms"
            subtitle={sub("Searches that showed this profile. Google reports small counts as “< N”.")}
          />
          <TableCard title="Top search terms" maxHeight={420}>
            <DataTable>
              <thead>
                <tr>
                  <Th>Search term</Th>
                  <Th align="right">Impressions</Th>
                  <Th align="right">Prior period</Th>
                </tr>
              </thead>
              <tbody>
                {data.keywords.map((k) => (
                  <tr key={k.keyword}>
                    <Td>{k.keyword}</Td>
                    <Td align="right" mono>
                      {fmtKeywordValue(k.impressions, k.threshold)}
                    </Td>
                    <Td align="right" mono>
                      {fmtKeywordValue(k.priorImpressions, k.priorThreshold)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </TableCard>
        </>
      )}
    </div>
  );
}

/** Exact impressions win; threshold-only shows `< N`; neither shows a dash. */
function fmtKeywordValue(
  impressions: number | null,
  threshold: number | null
): string {
  if (impressions != null) return fmtNum(impressions);
  if (threshold != null) return `< ${fmtNum(threshold)}`;
  return "—";
}
