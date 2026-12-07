"use client";

import { Fragment } from "react";

// Search Console source page: Impressions and Clicks charts, four KPI cards, top pages and top
// searches (each figure with its change underneath), then the one-client SEO reports.

import { AreaSparkline } from "../charts";
import { SourceHeader } from "../SourceHeader";
import {
  ChartCard,
  TableCard,
  SourceKpiCard,
  SectionTitle,
  DataTable,
  DeltaPill,
  Th,
  Td,
  fmtNum,
  fmtPct,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { GscSection as GscData } from "@/lib/analytics/detailed-types";

function Total({ value, current, prior }: { value: string; current: number; prior?: number | null }) {
  return (
    <span className="flex items-baseline gap-2">
      <span className="text-[20px] font-bold tabular-nums">{value}</span>
      <DeltaPill current={current} prior={prior} />
    </span>
  );
}

function Stacked({ value, current, prior }: { value: string; current: number; prior: number | null }) {
  return (
    <span className="inline-flex flex-col items-end gap-0.5">
      <span className="font-semibold text-foreground">{value}</span>
      <DeltaPill current={current} prior={prior} />
    </span>
  );
}

function EmptyRow() {
  return (
    <tr>
      <td colSpan={3} className="px-2.5 py-6 text-center text-[13px] text-muted-foreground">
        No data in this period.
      </td>
    </tr>
  );
}

/** "https://site.com/roof-repair/" → "/roof-repair/". */
function pathOf(url: string): string {
  try {
    return new URL(url).pathname || url;
  } catch {
    return url;
  }
}

export function GscView({
  data,
  meta,
  scopeLabel,
  clientFacing = false,
}: {
  data: GscData;
  meta: SourceMeta;
  scopeLabel?: string;
  /** The client's report link: no explanations, CTAs or re-run buttons. */
  clientFacing?: boolean;
}) {
  const sub = (text: string) => (clientFacing ? undefined : text);
  const s = data.summary;
  const p = data.priorSummary;

  const clicks = data.daily.map((d) => ({ date: d.date, value: d.clicks }));
  const impressions = data.daily.map((d) => ({ date: d.date, value: d.impressions }));

  return (
    <div className="space-y-5">
      <SourceHeader clientFacing={clientFacing} meta={meta} scopeLabel={scopeLabel} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          title="Impressions"
          subtitle="Times the site showed in Google search"
          right={<Total value={fmtNum(s.impressions)} current={s.impressions} prior={p?.impressions} />}
        >
          <AreaSparkline buckets={impressions} label="impressions" height={220} />
        </ChartCard>
        <ChartCard
          title="Clicks"
          subtitle="Previous period dashed"
          right={<Total value={fmtNum(s.clicks)} current={s.clicks} prior={p?.clicks} />}
        >
          <AreaSparkline buckets={clicks} comparison={data.dailyPriorClicks} label="clicks" height={220} />
        </ChartCard>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SourceKpiCard label="Impressions" value={fmtNum(s.impressions)} current={s.impressions} prior={p?.impressions} spark={impressions.map((d) => d.value)} />
        <SourceKpiCard label="Clicks" value={fmtNum(s.clicks)} current={s.clicks} prior={p?.clicks} spark={clicks.map((d) => d.value)} />
        <SourceKpiCard
          label="Click rate"
          value={s.impressions > 0 ? fmtPct(s.ctr, 2) : "—"}
          current={s.impressions > 0 ? s.ctr : null}
          prior={p && p.impressions > 0 ? p.ctr : null}
          spark={data.daily.map((d) => d.ctr)}
        />
        <SourceKpiCard
          label="Average position"
          value={s.avgPosition > 0 ? s.avgPosition.toFixed(1) : "—"}
          current={s.avgPosition > 0 ? s.avgPosition : null}
          prior={p && p.avgPosition > 0 ? p.avgPosition : null}
          invertDelta
          spark={data.daily.filter((d) => d.position > 0).map((d) => -d.position)}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <TableCard title="Top pages" subtitle="By clicks">
          <DataTable>
            <thead>
              <tr>
                <Th>Page</Th>
                <Th align="right">Clicks</Th>
                <Th align="right">Impressions</Th>
              </tr>
            </thead>
            <tbody>
              {data.topPages.length === 0 && <EmptyRow />}
              {data.topPages.slice(0, 10).map((pg, i) => (
                <tr key={i}>
                  <Td>
                    <span className="block max-w-[320px] truncate text-foreground" title={pg.page}>
                      {pathOf(pg.page)}
                    </span>
                  </Td>
                  <Td align="right">
                    <Stacked value={fmtNum(pg.clicks)} current={pg.clicks} prior={pg.clicksPrior} />
                  </Td>
                  <Td align="right">
                    <Stacked value={fmtNum(pg.impressions)} current={pg.impressions} prior={pg.impressionsPrior} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableCard>
        <TableCard title="Top searches" subtitle="By clicks">
          <DataTable>
            <thead>
              <tr>
                <Th>Search</Th>
                <Th align="right">Clicks</Th>
                <Th align="right">Impressions</Th>
              </tr>
            </thead>
            <tbody>
              {data.topQueries.length === 0 && <EmptyRow />}
              {data.topQueries.slice(0, 10).map((q, i) => (
                <tr key={i}>
                  <Td>
                    <span className="block max-w-[320px] truncate text-foreground" title={q.query}>
                      {q.query}
                    </span>
                  </Td>
                  <Td align="right">
                    <Stacked value={fmtNum(q.clicks)} current={q.clicks} prior={q.clicksPrior} />
                  </Td>
                  <Td align="right">
                    <Stacked value={fmtNum(q.impressions)} current={q.impressions} prior={q.impressionsPrior} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableCard>
      </div>

      {/* Branded vs non-branded — single-client only (`null` = portfolio or no
          brand terms derivable). Sits just under the trend chart, framing the
          organic picture before the keyword-level detail. */}
      {data.brandedSplit !== null && (() => {
        const bs = data.brandedSplit;
        const total = bs.branded.clicks + bs.nonBranded.clicks;
        const nbShare = total > 0 ? bs.nonBranded.clicks / total : 0;
        const bShare = total > 0 ? bs.branded.clicks / total : 0;
        return (
          <>
            <SectionTitle
              title="Branded vs non-branded"
              subtitle={sub("Existing awareness vs new demand your SEO captured")}
            />
            <ChartCard title="Organic clicks by intent">
              {!clientFacing && (
                <p className="mb-4 text-xs leading-relaxed text-muted-foreground">
                  <span style={{ color: "var(--text-1, currentColor)" }}>Branded</span>{" "}
                  searches name the business directly (e.g. &ldquo;{bs.brandTerms[0] ?? "your brand"}&rdquo;) —
                  people who already knew you.{" "}
                  <span style={{ color: "var(--text-1, currentColor)" }}>Non-branded</span>{" "}
                  searches describe the service or problem (e.g. &ldquo;emergency plumber near me&rdquo;) —
                  strangers your SEO brought in. Rising non-branded share is the honest
                  signal that organic is winning <em>new</em> demand.
                </p>
              )}
              <div className="grid gap-3.5 grid-cols-2">
                <SourceKpiCard
                  label="Non-branded clicks"
                  value={fmtNum(bs.nonBranded.clicks)}
                  context={`${fmtPct(nbShare, 0)} of organic · vs ${fmtNum(
                    bs.priorNonBranded.clicks
                  )} prior`}
                  current={bs.nonBranded.clicks}
                  prior={bs.priorNonBranded.clicks}
                />
                <SourceKpiCard
                  label="Branded clicks"
                  value={fmtNum(bs.branded.clicks)}
                  context={`${fmtPct(bShare, 0)} of organic · vs ${fmtNum(
                    bs.priorBranded.clicks
                  )} prior`}
                  current={bs.branded.clicks}
                  prior={bs.priorBranded.clicks}
                />
              </div>
              {!clientFacing && (
                <p className="mt-3 text-[11px] text-muted-foreground/70">
                  Detected via: {bs.brandTerms.join(", ")}
                </p>
              )}
            </ChartCard>
          </>
        );
      })()}

      {/* Striking distance, CTR opportunities and cannibalization are the agency's to-do lists, not
          results: never on the client's report (clientFacing). */}
      {/* Striking distance — placed above Top queries/pages: it's the most
          actionable organic report (fastest ranking wins), so it leads.
          Single-client only: `null` = portfolio view, so the whole section is
          omitted; `[]` = single client with nothing in the 4–20 band, so we
          show an empty state instead of a bare table. */}
      {!clientFacing && data.strikingKeywords !== null && (
        <>
          <SectionTitle
            title="Striking distance"
            subtitle="Keywords on positions 4–20 — your fastest ranking wins"
          />

          {data.strikingKeywords.length === 0 ? (
            <TableCard title="Striking distance">
              <div className="px-1 py-8 text-center text-sm text-muted-foreground">
                No keywords in the 4–20 band this period.
              </div>
            </TableCard>
          ) : (
            <TableCard title="Opportunities">
              <DataTable>
                <thead>
                  <tr>
                    <Th>Keyword</Th>
                    <Th>Page</Th>
                    <Th align="right">Pos.</Th>
                    <Th align="right">Move</Th>
                    <Th align="right">Impr.</Th>
                    <Th align="right">Clicks</Th>
                    <Th align="right">CTR</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.strikingKeywords.map((k, i) => (
                    <tr key={i}>
                      <Td>
                        <span style={{ color: "var(--text-0, currentColor)" }}>
                          {k.query}
                        </span>
                      </Td>
                      <Td>
                        <span
                          style={{
                            color: "var(--text-2, currentColor)",
                            fontFamily: "var(--font-geist-mono, monospace)",
                            fontSize: 12,
                          }}
                        >
                          {k.page}
                        </span>
                      </Td>
                      <Td align="right" mono>
                        {k.position > 0 ? k.position.toFixed(1) : "—"}
                      </Td>
                      <Td align="right">
                        {/* Lower position is better → invertDelta. */}
                        <DeltaPill
                          current={k.position}
                          prior={k.positionPrior}
                          invertDelta
                        />
                      </Td>
                      <Td align="right" mono>
                        {fmtNum(k.impressions)}
                      </Td>
                      <Td align="right" mono>
                        {fmtNum(k.clicks)}
                      </Td>
                      <Td align="right" mono>
                        {fmtPct(k.ctr, 1)}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </TableCard>
          )}
        </>
      )}

      {/* Keyword movement — single-client only (`null` = portfolio). The
          "what changed" narrative: keywords gained, lost, risen, fallen. */}
      {data.keywordMovement !== null && (() => {
        const m = data.keywordMovement;
        const moreLine = (shown: number, total: number) =>
          total > shown ? (
            <p className="mt-2 text-[11px] text-muted-foreground/70">
              +{fmtNum(total - shown)} more
            </p>
          ) : null;

        const moveTable = (
          rows: typeof m.improved,
          good: boolean
        ) => (
          <DataTable>
            <thead>
              <tr>
                <Th>Keyword</Th>
                <Th align="right">From → To</Th>
                <Th align="right">Impr.</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((k, i) => (
                <tr key={i}>
                  <Td>
                    <span style={{ color: "var(--text-0, currentColor)" }}>
                      {k.query}
                    </span>
                  </Td>
                  <Td align="right" mono>
                    <span className={good ? "text-emerald-400" : "text-rose-400"}>
                      {k.positionPrior != null ? k.positionPrior.toFixed(1) : "—"}
                      {" → "}
                      {k.position > 0 ? k.position.toFixed(1) : "—"}
                    </span>
                  </Td>
                  <Td align="right" mono>
                    {fmtNum(k.impressions)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        );

        const simpleList = (rows: typeof m.gained, posLabel: string) => (
          <DataTable>
            <thead>
              <tr>
                <Th>Keyword</Th>
                <Th align="right">{posLabel}</Th>
                <Th align="right">Impr.</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((k, i) => {
                const pos = posLabel === "Prior pos." ? k.positionPrior : k.position;
                return (
                  <tr key={i}>
                    <Td>
                      <span style={{ color: "var(--text-0, currentColor)" }}>
                        {k.query}
                      </span>
                    </Td>
                    <Td align="right" mono>
                      {pos != null && pos > 0 ? pos.toFixed(1) : "—"}
                    </Td>
                    <Td align="right" mono>
                      {fmtNum(k.impressions)}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        );

        return (
          <>
            <SectionTitle
              title="Keyword movement"
              subtitle={sub("vs prior period — what entered, dropped, rose, or fell")}
            />

            <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-4">
              <SourceKpiCard label="New keywords" value={fmtNum(m.counts.gained)} />
              <SourceKpiCard label="Lost" value={fmtNum(m.counts.lost)} />
              <SourceKpiCard label="Improved" value={fmtNum(m.counts.improved)} />
              <SourceKpiCard label="Declined" value={fmtNum(m.counts.declined)} />
            </div>

            <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-2">
              <TableCard title="Biggest improvements">
                {m.improved.length > 0 ? (
                  <>
                    {moveTable(m.improved, true)}
                    {moreLine(m.improved.length, m.counts.improved)}
                  </>
                ) : (
                  <div className="px-1 py-8 text-center text-sm text-muted-foreground">
                    No keywords improved ≥3 positions.
                  </div>
                )}
              </TableCard>
              <TableCard title="Biggest declines">
                {m.declined.length > 0 ? (
                  <>
                    {moveTable(m.declined, false)}
                    {moreLine(m.declined.length, m.counts.declined)}
                  </>
                ) : (
                  <div className="px-1 py-8 text-center text-sm text-muted-foreground">
                    No keywords declined ≥3 positions.
                  </div>
                )}
              </TableCard>
            </div>

            <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-2">
              <TableCard title="New keywords">
                {m.gained.length > 0 ? (
                  <>
                    {simpleList(m.gained, "Pos.")}
                    {moreLine(m.gained.length, m.counts.gained)}
                  </>
                ) : (
                  <div className="px-1 py-8 text-center text-sm text-muted-foreground">
                    No new keywords this period.
                  </div>
                )}
              </TableCard>
              <TableCard title="Lost keywords">
                {m.lost.length > 0 ? (
                  <>
                    {simpleList(m.lost, "Prior pos.")}
                    {moreLine(m.lost.length, m.counts.lost)}
                  </>
                ) : (
                  <div className="px-1 py-8 text-center text-sm text-muted-foreground">
                    No lost keywords this period.
                  </div>
                )}
              </TableCard>
            </div>
          </>
        );
      })()}

      {/* CTR opportunities — single-client only (`null` = portfolio). Keywords
          that rank well but are under-clicked vs the expected CTR for their
          position — title/meta fixes with estimated click upside. */}
      {!clientFacing && data.ctrOutliers !== null && (
        <>
          <SectionTitle
            title="CTR opportunities"
            subtitle="Ranking well but under-clicked — title & meta fixes"
          />
          {data.ctrOutliers.length === 0 ? (
            <TableCard title="CTR opportunities">
              <div className="px-1 py-8 text-center text-sm text-muted-foreground">
                No CTR outliers — snippets are performing in line with position.
              </div>
            </TableCard>
          ) : (
            <TableCard
              title="Under-clicked keywords"
              subtitle="These keywords rank well but get fewer clicks than normal for their position — usually a weak title tag or meta description. Rewriting the snippet could recover the estimated clicks."
            >
              <DataTable>
                <thead>
                  <tr>
                    <Th>Keyword</Th>
                    <Th>Page</Th>
                    <Th align="right">Pos.</Th>
                    <Th align="right">Impr.</Th>
                    <Th align="right">CTR</Th>
                    <Th align="right">Expected</Th>
                    <Th align="right">Est. clicks</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.ctrOutliers.map((o, i) => (
                    <tr key={i}>
                      <Td>
                        <span style={{ color: "var(--text-0, currentColor)" }}>
                          {o.query}
                        </span>
                      </Td>
                      <Td>
                        <span
                          style={{
                            color: "var(--text-2, currentColor)",
                            fontFamily: "var(--font-geist-mono, monospace)",
                            fontSize: 12,
                          }}
                        >
                          {o.page}
                        </span>
                      </Td>
                      <Td align="right" mono>
                        {o.position > 0 ? o.position.toFixed(1) : "—"}
                      </Td>
                      <Td align="right" mono>
                        {fmtNum(o.impressions)}
                      </Td>
                      <Td align="right" mono>
                        <span className="text-amber-400">{fmtPct(o.ctr, 1)}</span>
                      </Td>
                      <Td align="right" mono>
                        {fmtPct(o.expectedCtr, 1)}
                      </Td>
                      <Td align="right" mono>
                        <span className="text-emerald-400">+{fmtNum(o.clickUpside)}</span>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </TableCard>
          )}
        </>
      )}

      {/* Keyword cannibalization — single-client only (`null` = portfolio).
          Queries where multiple pages compete, splitting clicks. Grouped:
          query header + indented competing-page rows. */}
      {!clientFacing && data.cannibalization !== null && (
        <>
          <SectionTitle
            title="Keyword cannibalization"
            subtitle="Multiple pages competing for the same search"
          />
          {data.cannibalization.length === 0 ? (
            <TableCard title="Cannibalization">
              <div className="px-1 py-8 text-center text-sm text-muted-foreground">
                No cannibalization detected — each query is owned by a single page.
              </div>
            </TableCard>
          ) : (
            <TableCard
              title="Competing pages"
              subtitle="When several pages rank for the same query they split clicks and dilute authority. Consolidate or redirect the weaker pages into the strongest one."
            >
              <DataTable>
                <thead>
                  <tr>
                    <Th>Page</Th>
                    <Th align="right">Pos.</Th>
                    <Th align="right">Impr.</Th>
                    <Th align="right">Clicks</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.cannibalization.map((c, ci) => (
                    <Fragment key={ci}>
                      <tr>
                        <td
                          colSpan={4}
                          style={{
                            padding: "10px 16px",
                            background: "var(--accent-soft, rgba(100,116,139,0.06))",
                            borderBottom:
                              "1px solid var(--line, rgba(220,226,222,0.08))",
                          }}
                        >
                          <span
                            className="font-semibold"
                            style={{ color: "var(--text-0, currentColor)" }}
                          >
                            {c.query}
                          </span>
                          <span className="ml-2 text-[11px] text-muted-foreground tabular-nums">
                            {c.pageCount} pages · {fmtNum(c.totalImpressions)} impr.
                          </span>
                        </td>
                      </tr>
                      {c.pages.map((p, pi) => (
                        <tr key={pi}>
                          <Td>
                            <span
                              style={{
                                color: "var(--text-2, currentColor)",
                                fontFamily: "var(--font-geist-mono, monospace)",
                                fontSize: 12,
                                paddingLeft: 12,
                              }}
                            >
                              {p.page}
                            </span>
                          </Td>
                          <Td align="right" mono>
                            {p.position > 0 ? p.position.toFixed(1) : "—"}
                          </Td>
                          <Td align="right" mono>
                            {fmtNum(p.impressions)}
                          </Td>
                          <Td align="right" mono>
                            {fmtNum(p.clicks)}
                          </Td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </DataTable>
            </TableCard>
          )}
        </>
      )}

    </div>
  );
}
