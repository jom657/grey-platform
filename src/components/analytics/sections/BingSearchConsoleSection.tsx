import { AnalyticsCard } from "../AnalyticsCard";
import { AreaSparkline } from "../charts";
import {
  AnalyticsDataTable,
  MetricCell,
  MetricTile,
  SectionHeader,
  Subsection,
  fmtDecimal,
  fmtNum,
  fmtPct,
} from "../primitives";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import type { BingSection as BingSectionData } from "@/lib/magnet/detailed-types";

/**
 * Bing Webmaster Tools — live from the GetRankAndTrafficStats API. Layout
 * mirrors the Google Search Console section so the two read side-by-side.
 *
 * Renders "Not configured" inline when BING_WEBMASTER_API_KEY isn't set,
 * matching the LSA-panel pattern: keep the section visible so admins know
 * the integration exists, but skip the live network call.
 */
export function BingSearchConsoleSection({ data }: { data: BingSectionData }) {
  const s = data.summary;
  const p = data.priorSummary;

  return (
    <AnalyticsCard accent="primary" variant="container" className="scroll-mt-24">
      <SectionHeader
        iconImage={PLATFORM_LOGOS.bing.url}
        title="Bing Search Console"
        subtitle={
          data.configured
            ? "Organic surface from Bing Webmaster Tools"
            : "Set BING_WEBMASTER_API_KEY to enable"
        }
      />

      {!data.configured ? (
        <div className="rounded-lg border border-dashed border-border/70 p-6 text-center text-[12.5px] text-muted-foreground">
          Bing Webmaster integration is not configured.
          <span className="block mt-1 text-[11.5px] text-muted-foreground/80">
            Add{" "}
            <code className="font-mono">BING_WEBMASTER_API_KEY</code> to the
            environment to start pulling clicks, impressions, and rank from
            the live API.
          </span>
        </div>
      ) : (
        <>
          <Subsection label="Headline metrics" hint="vs equal-length prior period">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <MetricTile
                label="Clicks"
                accent="primary"
                value={fmtNum(s.clicks)}
                prior={p ? fmtNum(p.clicks) : undefined}
                currentRaw={s.clicks}
                priorRaw={p?.clicks}
              />
              <MetricTile
                label="Impressions"
                accent="sky"
                value={fmtNum(s.impressions)}
                prior={p ? fmtNum(p.impressions) : undefined}
                currentRaw={s.impressions}
                priorRaw={p?.impressions}
              />
              <MetricTile
                label="CTR"
                accent="emerald"
                value={fmtPct(s.ctr, 2)}
                prior={p ? fmtPct(p.ctr, 2) : undefined}
                currentRaw={s.ctr}
                priorRaw={p?.ctr}
              />
              <MetricTile
                label="Avg position"
                accent="amber"
                value={fmtDecimal(s.avgPosition, 1)}
                prior={p ? fmtDecimal(p.avgPosition, 1) : undefined}
                currentRaw={s.avgPosition}
                priorRaw={p?.avgPosition}
                // Lower position is better — flip the delta colors.
                positiveIsGood={false}
              />
            </div>
          </Subsection>

          {data.daily.length > 0 && (
            <Subsection
              wrap
              label="Daily clicks"
              hint={
                <>
                  Total:{" "}
                  <span className="font-semibold text-foreground/80 tabular-nums">
                    {fmtNum(s.clicks)}
                  </span>
                </>
              }
            >
              <AreaSparkline
                buckets={data.daily.map((d) => ({ date: d.date, value: d.clicks }))}
                accent="text-primary"
                label="bing-daily-clicks"
              />
            </Subsection>
          )}

          {data.perSite.length > 0 && (
            <Subsection label="By site">
              <AnalyticsDataTable
                rows={data.perSite}
                maxHeight={320}
                columns={[
                  {
                    key: "site",
                    header: "Site",
                    render: (r) => (
                      <span
                        title={r.site}
                        className="font-medium truncate inline-block max-w-[260px]"
                      >
                        {r.site}
                      </span>
                    ),
                  },
                  {
                    key: "clicks",
                    header: "Clicks",
                    align: "right",
                    render: (r) => <MetricCell value={r.clicks} prior={r.clicksPrior} format="number" />,
                  },
                  {
                    key: "impressions",
                    header: "Impressions",
                    align: "right",
                    render: (r) => <MetricCell value={r.impressions} prior={r.impressionsPrior} format="number" />,
                  },
                  {
                    key: "avgPos",
                    header: "Avg position",
                    align: "right",
                    render: (r) => <MetricCell value={r.avgPosition} prior={r.avgPositionPrior} format="decimal" digits={1} positiveIsGood={false} />,
                  },
                ]}
              />
            </Subsection>
          )}

          {data.daily.length === 0 && data.perSite.length === 0 && (
            <div className="mt-2 rounded-lg border border-dashed border-border/70 p-6 text-center text-[12.5px] text-muted-foreground">
              No Bing data returned for the selected window. Make sure the
              client&rsquo;s site is verified in Bing Webmaster Tools and that
              the API key has access.
            </div>
          )}
        </>
      )}
    </AnalyticsCard>
  );
}
