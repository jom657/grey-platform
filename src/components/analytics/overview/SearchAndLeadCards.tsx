// One-client Overview cards from the detailed read (no extra query): searches close to page 1,
// top pages, website visits by channel and the latest form leads. Each is left out when its
// source has nothing for the period.
import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";
import { fmtNum } from "../number-format";
import { BarList, ChartCard, DataTable, DeltaPill, TableCard, Td, Th } from "../source-primitives";
import { ago } from "./ClientActionCards";

const ROWS = 5;

/** "https://site.com/services/roofing/" → "/services/roofing/". */
export function pagePath(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search || "/";
  } catch {
    return url;
  }
}

export function CloseToPageOneCard({ rows }: { rows: NonNullable<DetailedAnalytics["gsc"]["strikingKeywords"]> }) {
  return (
    <TableCard title="Close to page 1" subtitle="Searches in positions 4 to 20 with the most views: the quickest wins" maxHeight={null}>
      <DataTable>
        <thead>
          <tr>
            <Th>Search</Th>
            <Th align="right" width="80px">
              Position
            </Th>
            <Th align="right" width="80px">
              Views
            </Th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, ROWS).map((r) => (
            <tr key={r.query}>
              <Td className="max-w-0">
                <span className="block truncate" title={`${r.query} (${pagePath(r.page)})`}>
                  {r.query}
                </span>
              </Td>
              <Td align="right">{r.position.toFixed(1)}</Td>
              <Td align="right">{fmtNum(r.impressions)}</Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </TableCard>
  );
}

export function TopPagesCard({ rows }: { rows: DetailedAnalytics["gsc"]["topPages"] }) {
  const top = [...rows].sort((a, b) => b.clicks - a.clicks).slice(0, ROWS);
  return (
    <TableCard title="Top pages" subtitle="Pages people reach from Google search" maxHeight={null}>
      <DataTable>
        <thead>
          <tr>
            <Th>Page</Th>
            <Th align="right" width="70px">
              Clicks
            </Th>
            <Th align="right" width="90px">
              Change
            </Th>
          </tr>
        </thead>
        <tbody>
          {top.map((r) => (
            <tr key={r.page}>
              <Td className="max-w-0">
                <span className="block truncate" title={r.page}>
                  {pagePath(r.page)}
                </span>
              </Td>
              <Td align="right">{fmtNum(r.clicks)}</Td>
              <Td align="right">
                <DeltaPill current={r.clicks} prior={r.clicksPrior} />
              </Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </TableCard>
  );
}

export function ChannelsCard({ rows }: { rows: DetailedAnalytics["ga"]["sessionsByChannel"] }) {
  const data = [...rows]
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 6)
    .map((r) => ({ label: r.channel, value: r.sessions }));
  return (
    <ChartCard title="Website visits by channel" subtitle="Where this period's visits came from">
      <BarList data={data} formatValue={fmtNum} />
    </ChartCard>
  );
}

export function LatestLeadsCard({ rows }: { rows: DetailedAnalytics["ghlForms"]["recent"] }) {
  return (
    <ChartCard title="Latest leads" subtitle="Newest form submissions">
      <ul>
        {rows.slice(0, ROWS).map((r, i) => (
          <li key={i} className="border-t border-[var(--an-line)] py-2 text-[13px] first:border-t-0">
            <div className="flex items-center justify-between gap-3">
              <span className="truncate font-medium">{r.full_name ?? "Someone"}</span>
              <span className="shrink-0 text-[12px] text-muted-foreground">{ago(r.created_date)}</span>
            </div>
            <p className="truncate text-muted-foreground">{[r.form_type, r.source].filter(Boolean).join(" · ") || "Form"}</p>
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}
