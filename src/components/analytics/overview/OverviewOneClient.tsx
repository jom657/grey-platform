"use client";

// Overview for one client: six KPI cards, Before vs after, the search trend, top searches and
// leads, reviews and unanswered Local Services messages, Keyword positions, close to page 1 and
// top pages, visits by channel and the latest leads, Business Profile actions and ad spend, then
// the work done and the map grid nudge (team and agency).
import type { ClientActivity, ClientHighlights } from "@/actions/analytics";
import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";
import type { OverviewKpis, PlatformLinks } from "@/lib/analytics/types";
import { AreaSparkline } from "../charts";
import { AnimatedNumber } from "../AnimatedNumber";
import { deriveKpiSparklines } from "../kpi-sparklines";
import { fmtNum } from "../number-format";
import { BarList, ChartCard, DataTable, DeltaPill, TableCard, Td, Th } from "../source-primitives";
import { AdSpendDonut, KpiRow } from "./OverviewAllClients";
import { BeforeAfterCard } from "./BeforeAfterCard";
import { KeywordRankingsCard } from "./KeywordRankingsCard";
import { NOT_CONNECTED, kpiCards } from "./kpi-cards";
import { LoadingBlock } from "./LoadingBlock";
import { LsaAwaitingCard, MapGridSetupCard, ReviewsCard, WorkDoneCard } from "./ClientActionCards";
import { ChannelsCard, CloseToPageOneCard, LatestLeadsCard, TopPagesCard } from "./SearchAndLeadCards";

/** Two cards side by side on wide screens, or the one there is at full width. */
function Pair({ children }: { children: React.ReactNode[] }) {
  const shown = children.filter(Boolean);
  if (shown.length === 0) return null;
  return <div className={`grid grid-cols-1 gap-4 ${shown.length > 1 ? "min-[1100px]:grid-cols-2" : ""}`}>{shown}</div>;
}

function LeadsCard({ kpis }: { kpis: OverviewKpis }) {
  const { current, prior } = kpis.leads;
  const max = Math.max(current, prior);
  const bar = (label: string, value: number, period: "current" | "prior", fill: string) => (
    <div>
      <div className="flex justify-between text-[13px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-semibold tabular-nums">{fmtNum(value)}</span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--an-sunk)]">
        <div data-period={period} style={{ width: `${max > 0 ? Math.round((value / max) * 100) : 0}%` }} className={`an-bar-x h-full rounded-full ${fill}`} />
      </div>
    </div>
  );
  return (
    <ChartCard title="Leads">
      {current === 0 && prior === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted-foreground">No leads in this period</p>
      ) : (
        <>
          <p className="flex items-baseline gap-2">
            <AnimatedNumber value={fmtNum(current)} className="text-[30px] font-bold tracking-tight" />
            <DeltaPill current={current} prior={prior} />
          </p>
          <div className="mt-3 grid gap-3">
            {bar("This period", current, "current", "bg-[var(--an-series)]")}
            {bar("Previous period", prior, "prior", "bg-[var(--an-grey)]")}
          </div>
        </>
      )}
    </ChartCard>
  );
}

function ProfileActionsCard({ gbp }: { gbp: DetailedAnalytics["gbp"] }) {
  const rows = [
    { label: "Calls", key: "calls" },
    { label: "Direction requests", key: "directions" },
    { label: "Website clicks", key: "websiteClicks" },
  ] as const;
  return (
    <TableCard title="Business Profile actions" maxHeight={null}>
      <DataTable>
        <thead>
          <tr>
            <Th>Action</Th>
            <Th align="right">This period</Th>
            <Th align="right">Previous</Th>
            <Th align="right">Change</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <Td>{r.label}</Td>
              <Td align="right">{fmtNum(gbp.summary.current[r.key])}</Td>
              <Td align="right">{fmtNum(gbp.summary.prior[r.key])}</Td>
              <Td align="right">
                <DeltaPill current={gbp.summary.current[r.key]} prior={gbp.summary.prior[r.key]} />
              </Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </TableCard>
  );
}

export function OneClientBody({
  kpis,
  detailed,
  loading = false,
  windowLabel,
  highlights,
  activity = null,
  links = null,
  clientFacing = false,
}: {
  kpis: OverviewKpis;
  detailed: DetailedAnalytics | null;
  /** The detailed read for this period is still on the way. */
  loading?: boolean;
  windowLabel: string;
  highlights: ClientHighlights | null;
  /** Reviews, unanswered LSA messages, work done; null while loading or on the client's report. */
  activity?: ClientActivity | null;
  /** The client's connected sources; unconnected cards read "—". Null while loading. */
  links?: PlatformLinks | null;
  /** The client's report link: cards for sources the client hasn't connected are left out (no
   *  "Not connected" setup state), and nothing waits on a loading block (the page loads it all). */
  clientFacing?: boolean;
}) {
  const allCards = kpiCards(kpis, deriveKpiSparklines(kpis, detailed), "one", links);
  const cards = clientFacing ? allCards.filter((c) => c.context !== NOT_CONNECTED) : allCards;
  const daily = detailed?.gsc.daily ?? [];
  const topSearches = [...(detailed?.gsc.topQueries ?? [])]
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 5)
    .map((q) => ({ label: q.query, value: q.clicks }));
  const hasSpend = kpis.spend.google > 0 || kpis.spend.fb > 0 || kpis.spend.lsa > 0;
  const gbp = detailed?.gbp.connected ? detailed.gbp : null;
  const ready = !loading && detailed != null;
  // A fix-it list for the agency: never on the client's report (like the Search Console tab).
  const striking = ready && !clientFacing ? detailed.gsc.strikingKeywords ?? [] : [];
  const pages = ready ? (detailed.gsc.topPages ?? []).filter((p) => p.clicks > 0) : [];
  const channels = ready ? (detailed.ga.sessionsByChannel ?? []).filter((c) => c.sessions > 0) : [];
  const leads = ready ? detailed.ghlForms.recent ?? [] : [];
  const reviews = activity?.reviews ?? null;
  const lsa = activity?.lsaAwaiting ?? null;
  const w = activity?.workDone ?? null;
  // Nothing finished in the period: no card of zeros.
  const work = w && w.taskCount + w.blogPosts.length + w.photosPublished + w.seoFixesDone + w.reviewReplies > 0 ? w : null;

  return (
    <div className="an-stagger space-y-4">
      <KpiRow cards={cards} />
      {highlights?.beforeAfter && <BeforeAfterCard data={highlights.beforeAfter} />}
      {highlights === null && !clientFacing && (
        <ChartCard title="Before vs after and keyword rankings">
          <LoadingBlock height={72} />
        </ChartCard>
      )}
      <div className="grid grid-cols-1 gap-4 min-[1100px]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <ChartCard title="Performance trend" subtitle={`Search clicks, ${windowLabel.toLowerCase()}, previous period dashed`}>
          {loading ? (
            <LoadingBlock height={240} />
          ) : (
            <AreaSparkline
              buckets={daily.map((d) => ({ date: d.date, value: d.clicks }))}
              comparison={detailed?.gsc.dailyPriorClicks}
              label="clicks"
              height={240}
            />
          )}
        </ChartCard>
        <ChartCard title="Top searches" subtitle="By clicks">
          {loading ? <LoadingBlock /> : <BarList data={topSearches} formatValue={fmtNum} />}
        </ChartCard>
        <LeadsCard kpis={kpis} />
      </div>
      <Pair>
        {reviews && <ReviewsCard key="reviews" reviews={reviews} />}
        {lsa && links?.lsa && <LsaAwaitingCard key="lsa" rows={lsa} />}
      </Pair>
      {highlights?.rankings && <KeywordRankingsCard data={highlights.rankings} />}
      <Pair>
        {striking.length > 0 && <CloseToPageOneCard key="striking" rows={striking} />}
        {pages.length > 0 && <TopPagesCard key="pages" rows={pages} />}
      </Pair>
      <Pair>
        {channels.length > 0 && <ChannelsCard key="channels" rows={channels} />}
        {leads.length > 0 && <LatestLeadsCard key="leads" rows={leads} />}
      </Pair>
      {(gbp || hasSpend) && (
        <div className="grid grid-cols-1 gap-4 min-[1100px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          {gbp && <ProfileActionsCard gbp={gbp} />}
          {hasSpend && <AdSpendDonut kpis={kpis} />}
        </div>
      )}
      {work && <WorkDoneCard work={work} />}
      {activity?.mapGridSetupHref && <MapGridSetupCard href={activity.mapGridSetupHref} />}
    </div>
  );
}

/** The parent holds `highlights` (useHighlights), so leaving the Overview for a source tab and
 *  coming back doesn't read them again. */
export function OverviewOneClient({
  kpis,
  detailed,
  loading = false,
  windowLabel,
  highlights,
  activity = null,
  links = null,
}: {
  highlights: ClientHighlights | null;
  activity?: ClientActivity | null;
  kpis: OverviewKpis;
  detailed: DetailedAnalytics | null;
  loading?: boolean;
  windowLabel: string;
  links?: PlatformLinks | null;
}) {
  return (
    <OneClientBody kpis={kpis} detailed={detailed} loading={loading} windowLabel={windowLabel} highlights={highlights} activity={activity} links={links} />
  );
}
