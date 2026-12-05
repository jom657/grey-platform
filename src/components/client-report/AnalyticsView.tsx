import { AiVisibilityCard } from "./AiVisibilityCard";
import { HistoryBars } from "./HistoryBars";
import { MapGridCard } from "./MapGridCard";
import { RankingsCard } from "./RankingsCard";
import { SearchChart } from "./SearchChart";
import { ShareBars } from "./ShareBars";
import { changeText, fmtNumber, fmtPosition, monthName, previousMonth } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

const SECTION = "border-t border-border pt-8";

function Change({ value, prev, kind }: { value: number; prev: number | null; kind: "count" | "percent" | "position" }) {
  const c = changeText(value, prev, kind);
  if (!c.text) return null;
  return <span className={`ml-2 text-sm ${c.good === true ? "font-medium text-[color:var(--report-accent)]" : "text-muted-foreground"}`}>{c.text}</span>;
}

function Fig({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-[28px] font-semibold tabular-nums tracking-tight text-foreground">{children}</p>
    </div>
  );
}

function searchChange(n: number | null): string {
  if (n === null) return "";
  if (n === 0) return "Same";
  const v = Math.abs(n);
  const s = Number.isInteger(v) ? String(v) : v.toFixed(1);
  return `${n > 0 ? "Up" : "Down"} ${s}`;
}

/** The numbers view: search clicks, six months, top searches, how people arrive, the Google profile, then rankings, grid and AI cards. */
export function AnalyticsView({ report, all = false }: { report: ClientReport; all?: boolean }) {
  const { search, channels, profile, history } = report.analytics;
  const top = report.topSearches.slice(0, 5);
  const anything = !!(search || channels || profile || history || top.length || report.rankings || report.mapGrid || report.aiVisibility);
  // In the all-views (print) page an empty section would still force a page break, and Overview already says there's no data.
  if (all && !anything) return null;
  const when = report.live ? "this month" : `in ${monthName(report.month)}`;
  const emptyNote = report.live?.failed
    ? "Couldn't load this month's numbers"
    : report.empty && !(report.live && report.live.tiles.length === 0)
      ? "No data for this month yet"
      : "Your numbers will show here once your accounts are linked.";
  const cur = report.live ? "This month" : monthName(report.month);
  const prior = report.live ? "Same days last month" : monthName(previousMonth(report.month));
  const visits = channels?.reduce((s, c) => s + c.sessions, 0) ?? 0;
  return (
    <div className="grid max-w-[980px] gap-8">
      <div className="grid gap-3">
        {anything && report.analyticsVerdict ? (
          <h1 className="report-serif text-[clamp(30px,5vw,44px)] leading-tight text-foreground">{report.analyticsVerdict}</h1>
        ) : (
          !anything && <h1 className="text-[clamp(24px,3.6vw,34px)] font-semibold leading-tight text-foreground">Your numbers</h1>
        )}
        {!anything && <p className="text-muted-foreground">{emptyNote}</p>}
      </div>
      {search && (
        <section>
          <h2 className="text-lg font-semibold text-foreground">Clicks from Google search</h2>
          <p className="mb-3 text-sm text-muted-foreground">People who found you on Google and visited your website</p>
          <div className="mb-4 flex flex-wrap gap-x-9 gap-y-3">
            <Fig label="Clicks">
              {fmtNumber(search.clicks.value)}
              <Change value={search.clicks.value} prev={search.clicks.prev} kind="percent" />
            </Fig>
            <Fig label="Times you showed up">
              {fmtNumber(search.impressions.value)}
              <Change value={search.impressions.value} prev={search.impressions.prev} kind="percent" />
            </Fig>
            <Fig label="Average position">
              {fmtPosition(search.position.value)}
              <Change value={search.position.value} prev={search.position.prev} kind="position" />
            </Fig>
          </div>
          <SearchChart daily={search.daily} label={`Daily clicks from Google, ${report.live ? "this month" : monthName(report.month)} against ${report.live ? "last month" : monthName(previousMonth(report.month))}`} />
          <div className="mt-2 flex gap-5 text-[13px] text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="inline-block w-4 border-t-2 border-[color:var(--report-accent)]" />{cur}</span>
            {search.daily.some((d) => d.prev !== null) && (
              <span className="flex items-center gap-1.5"><span className="inline-block w-4 border-t-2 border-dashed border-muted-foreground" />{prior}</span>
            )}
          </div>
        </section>
      )}
      {history && history.months.length > 0 && (
        <section className={SECTION}>
          <h2 className="text-lg font-semibold text-foreground">
            {history.metric === "clicks" ? "Clicks from Google, last 6 months" : "Google profile actions, last 6 months"}
          </h2>
          <p className="mb-3 text-sm text-muted-foreground">{report.live ? `${monthName(report.month)} so far` : monthName(report.month)} is the last bar</p>
          <HistoryBars months={history.months} />
        </section>
      )}
      {top.length > 0 && (
        <section className={SECTION}>
          <h2 className="text-lg font-semibold text-foreground">Searches you show up for</h2>
          <p className="mb-3 text-sm text-muted-foreground">Your best searches {when}, and how far they moved</p>
          <table className="w-full text-[15px]">
            <thead>
              <tr className="border-b border-border text-left text-[13px] text-muted-foreground">
                <th className="pb-2 font-medium">Search</th>
                <th className="pb-2 text-right font-medium">Position</th>
                <th className="pb-2 text-right font-medium">Change</th>
              </tr>
            </thead>
            <tbody>
              {top.map((s) => (
                <tr key={s.query} className="border-b border-border">
                  <td className="py-2.5 pr-3 text-foreground">{s.query}</td>
                  <td className="whitespace-nowrap py-2.5 text-right tabular-nums text-foreground">{fmtPosition(s.position)}</td>
                  <td className={`whitespace-nowrap py-2.5 text-right tabular-nums ${s.positionChange !== null && s.positionChange > 0 ? "font-medium text-[color:var(--report-accent)]" : "text-muted-foreground"}`}>
                    {searchChange(s.positionChange)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {(channels || profile) && (
        <div className={`grid gap-8 min-[760px]:grid-cols-2 ${SECTION}`}>
          {channels && channels.length > 0 && (
            <section>
              <h2 className="text-lg font-semibold text-foreground">How people reach your website</h2>
              <p className="mb-3 text-sm text-muted-foreground">{fmtNumber(visits)} visits</p>
              <ShareBars
                label="How people reach your website"
                rows={channels.map((c) => ({ label: c.name, value: c.share, shown: `${c.share}%` }))}
              />
            </section>
          )}
          {profile && (
            <section>
              <h2 className="text-lg font-semibold text-foreground">Your Google profile</h2>
              <p className="mb-3 text-sm text-muted-foreground">Where people saw you, and what they did next</p>
              <div className="mb-3 flex flex-wrap gap-x-9 gap-y-3">
                <Fig label="Directions">{fmtNumber(profile.directions)}</Fig>
                <Fig label="Calls">{fmtNumber(profile.calls)}</Fig>
                <Fig label="Website clicks">{fmtNumber(profile.website)}</Fig>
              </div>
              {profile.views.search + profile.views.maps > 0 && (
                <>
                  <h3 className="mt-2 text-sm font-medium text-foreground">Where people saw you</h3>
                  <ShareBars
                    label="Where people saw you"
                    rows={[
                      { label: "Google search", value: profile.views.search, shown: fmtNumber(profile.views.search) },
                      { label: "Google Maps", value: profile.views.maps, shown: fmtNumber(profile.views.maps) },
                    ]}
                  />
                </>
              )}
              {profile.views.phone + profile.views.computer > 0 && (
                <>
                  <h3 className="mt-2 text-sm font-medium text-foreground">On what</h3>
                  <ShareBars
                    label="On what"
                    rows={[
                      { label: "Phone", value: profile.views.phone, shown: fmtNumber(profile.views.phone) },
                      { label: "Computer", value: profile.views.computer, shown: fmtNumber(profile.views.computer) },
                    ]}
                  />
                </>
              )}
            </section>
          )}
        </div>
      )}
      <RankingsCard report={report} />
      <MapGridCard report={report} />
      <AiVisibilityCard report={report} />
    </div>
  );
}
