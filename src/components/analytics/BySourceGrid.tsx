"use client";

// 3×3 source-tile grid. Each tile shows the source's brand icon, label,
// the headline KPI for that source, and an arrow that hints at click-through.
// Hover state tints the border to the source's identity color.
//
// Click → swaps the in-page source switcher to the source's view.
// Drives the discoverability story for the redesigned Overview: members can
// see at a glance which channels are hot and jump to the deep view.
//
// Tile composition departs from the SOURCES registry in two places:
//   • "Local Presence" is omitted — there's no headline metric for it.
//   • The single "GHL" registry entry is split into TWO tiles, Forms and
//     Calls, since each carries its own headline KPI + sparkline. Both
//     tiles jump to the combined GHL tab on click.

import { ArrowUpRight, Phone } from "lucide-react";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import { SOURCES, type SourceId, type SourceMeta } from "./source-registry";
import { MiniSparkline } from "./MiniSparkline";
import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";
import type { PlatformLinks } from "@/actions/analytics";

/** Number formatting matched to the design handoff:
 *    < 1k        → raw with commas (e.g. 162, 412)
 *    < 10k       → 2 decimals + "k" (e.g. 5.36k, 2.83k)
 *    < 1M        → 1 decimal + "k"  (e.g. 14.2k, 760.0k → trimmed to 760k for 100k+)
 *    ≥ 1M        → 1 decimal + "M" */
function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 100_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}k`;
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

function fmtMoney(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 100_000) return `$${Math.round(n / 1_000)}k`;
  if (n >= 10_000) return `$${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(2)}k`;
  return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n)}`;
}

type Headline = {
  label: string;
  value: string;
  /** Per-tile mini-sparkline series, mapped from the detailed payload. */
  spark: { value: number }[];
};

function headlineFor(
  meta: SourceMeta,
  detailed: DetailedAnalytics | null
): Headline {
  if (!detailed) return { label: meta.label, value: "—", spark: [] };
  switch (meta.id) {
    case "fb": {
      const s = detailed.fbAds.summary;
      const spark = (detailed.fbAds.daily ?? []).map((d) => ({ value: d.spend }));
      return { label: "Spend", value: fmtMoney(s.spend ?? 0), spark };
    }
    case "google": {
      const s = detailed.googleAds.summary;
      const spark = (detailed.googleAds.daily ?? []).map((d) => ({
        value: d.cost,
      }));
      return { label: "Cost", value: fmtMoney(s.cost ?? 0), spark };
    }
    case "lsa": {
      const s = detailed.lsa.summary;
      const spark = (detailed.lsa.daily ?? []).map((d) => ({ value: d.count }));
      return { label: "Leads", value: fmtCompact(s.total ?? 0), spark };
    }
    case "gsc": {
      const s = detailed.gsc.summary;
      const spark = (detailed.gsc.daily ?? []).map((d) => ({ value: d.clicks }));
      return { label: "Clicks", value: fmtCompact(s.clicks ?? 0), spark };
    }
    case "bing": {
      const s = detailed.bing.summary;
      const spark = (detailed.bing.daily ?? []).map((d) => ({ value: d.clicks }));
      return { label: "Clicks", value: fmtCompact(s.clicks ?? 0), spark };
    }
    case "ga": {
      const s = detailed.ga.summary;
      const spark = (detailed.ga.keyMetricsDaily ?? []).map((d) => ({
        value: d.total_users,
      }));
      return {
        label: "Total users",
        value: fmtCompact(s.totalUsers ?? 0),
        spark,
      };
    }
    case "gbp": {
      const s = detailed.gbp.summary.current;
      const spark = (detailed.gbp.daily ?? []).map((d) => ({ value: d.actions }));
      return {
        label: "Profile actions",
        value: detailed.gbp.hasData
          ? fmtCompact(s.calls + s.websiteClicks + s.directions)
          : "—",
        spark,
      };
    }
    case "llm": {
      const s = detailed.llm.summary;
      const spark = (detailed.llm.daily ?? []).map((d) => ({
        value: d.sessions,
      }));
      return { label: "Sessions", value: fmtCompact(s.sessions ?? 0), spark };
    }
    case "ghl": {
      // Combined GHL tile is not rendered any more — the grid splits this
      // into two virtual tiles (forms + calls) below. Kept for type
      // exhaustiveness; never reached.
      const forms = detailed.ghlForms.summary;
      const calls = detailed.ghlCalls.summary;
      const total = (forms.total ?? 0) + (calls.total ?? 0);
      return { label: "Conversations", value: fmtCompact(total), spark: [] };
    }
    default:
      return { label: meta.label, value: "—", spark: [] };
  }
}

/** Headlines for the two virtual GHL tiles — Forms and Calls each get
 *  their own sparkline + total so the grid mirrors the perceived split. */
function headlineGhlForms(detailed: DetailedAnalytics | null): Headline {
  if (!detailed) return { label: "Submissions", value: "—", spark: [] };
  const s = detailed.ghlForms.summary;
  const spark = (detailed.ghlForms.daily ?? []).map((d) => ({ value: d.count }));
  return { label: "Submissions", value: fmtCompact(s.total ?? 0), spark };
}
function headlineGhlCalls(detailed: DetailedAnalytics | null): Headline {
  if (!detailed) return { label: "Calls", value: "—", spark: [] };
  // HighLevel isn't fetched until live: "not available", never 0.
  if (!detailed.ghlCalls.available) return { label: "Calls", value: "—", spark: [] };
  const s = detailed.ghlCalls.summary;
  const spark = (detailed.ghlCalls.daily ?? []).map((d) => ({ value: d.count }));
  return { label: "Calls", value: fmtCompact(s.total ?? 0), spark };
}

/** A virtual tile entry — either a real SOURCES row or one of the two
 *  GHL splits. `linkedKey` selects which flag of `PlatformLinks` decides
 *  whether the tile is "Not connected" when the user is filtering to a
 *  single client. */
type GridTile = {
  key: string;
  jumpToId: SourceId;
  label: string;
  color: string;
  iconUrl?: string;
  Icon?: SourceMeta["Icon"];
  headline: (d: DetailedAnalytics | null) => Headline;
  /** Key on PlatformLinks. `null` = no linkage check (always shown). */
  linkedKey: keyof PlatformLinks | null;
};

function buildTiles(): GridTile[] {
  const tiles: GridTile[] = [];
  const linkedKeyById: Partial<Record<SourceId, keyof PlatformLinks>> = {
    fb: "fb",
    google: "googleAds",
    lsa: "lsa",
    gsc: "gsc",
    ga: "ga",
    gbp: "gbp",
  };
  for (const s of SOURCES) {
    // Only sources with a portfolio headline metric belong in the grid. This
    // skips overview, ghl (split into two virtual tiles below), and the
    // single-client on-demand tabs (local, siteHealth, llmVisibility,
    // rankTracker, backlinks) — all of which have no `detailedKey`.
    if (!s.detailedKey) continue;
    tiles.push({
      key: s.id,
      jumpToId: s.id,
      label: s.label,
      color: s.color,
      iconUrl: s.iconUrl,
      Icon: s.Icon,
      headline: (d) => headlineFor(s, d),
      linkedKey: linkedKeyById[s.id] ?? null,
    });
  }
  // GHL splits — Forms (purple) and Calls (organic green). Both tiles
  // jump to the combined GHL tab on click.
  tiles.push({
    key: "ghl-forms",
    jumpToId: "ghl",
    label: "GHL Forms",
    color: "#c084fc",
    iconUrl: PLATFORM_LOGOS.ghl.url,
    headline: headlineGhlForms,
    linkedKey: "ghl",
  });
  tiles.push({
    key: "ghl-calls",
    jumpToId: "ghl",
    label: "GHL Calls",
    color: "var(--c-organic, #34d399)",
    Icon: Phone,
    headline: headlineGhlCalls,
    linkedKey: "ghl",
  });
  return tiles;
}

export function BySourceGrid({
  detailed,
  links,
  loading = false,
  hideSources,
  onJumpTo,
}: {
  /** Tiles whose tab is hidden for this viewer (the agency portal). */
  hideSources?: ReadonlySet<SourceId>;
  detailed: DetailedAnalytics | null;
  /** Per-platform connection flags. Only set when filtering to a single
   *  client; null on the cross-client overview (where the question
   *  "is this connected?" has no answer at the portfolio level). */
  links?: PlatformLinks | null;
  /** True while the detailed payload is still fetching — tiles show a
   *  skeleton pulse instead of a bare "—" so the state reads as loading. */
  loading?: boolean;
  onJumpTo: (id: SourceId) => void;
}) {
  const tiles = buildTiles().filter((t) => !hideSources?.has(t.jumpToId));
  return (
    <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
      {tiles.map((s) => {
        const h = s.headline(detailed);
        const isUnlinked =
          links != null && s.linkedKey != null && !links[s.linkedKey];
        return (
          <button
            key={s.key}
            type="button"
            onClick={() => !isUnlinked && onJumpTo(s.jumpToId)}
            disabled={isUnlinked}
            className={`group text-left analytics-card-elevated relative !p-5 rounded-[12px] transition-all duration-200 ${
              isUnlinked ? "opacity-70 cursor-not-allowed" : "hover:-translate-y-[1px]"
            }`}
            style={
              {
                ["--src-color" as string]: s.color,
              } as React.CSSProperties
            }
            onMouseEnter={(e) => {
              if (isUnlinked) return;
              e.currentTarget.style.borderColor = `color-mix(in oklab, ${s.color} 38%, rgba(232, 226, 220, 0.12))`;
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = "";
            }}
          >
            <div className="flex items-center gap-3 mb-3">
              <span
                className="inline-flex h-8 w-8 items-center justify-center shrink-0"
                style={{
                  color: isUnlinked ? "var(--text-3, hsl(220 10% 40%))" : s.color,
                  filter: isUnlinked ? "grayscale(0.7) opacity(0.7)" : undefined,
                }}
              >
                {s.iconUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={s.iconUrl}
                    alt=""
                    className="h-8 w-8 object-contain"
                    loading="lazy"
                  />
                ) : s.Icon ? (
                  <s.Icon className="h-8 w-8" strokeWidth={1.6} />
                ) : null}
              </span>
              <span
                className={`text-[13.5px] font-semibold ${
                  isUnlinked ? "text-muted-foreground" : "text-foreground"
                }`}
              >
                {s.label}
              </span>
              {!isUnlinked && (
                <span
                  className="ml-auto text-muted-foreground group-hover:text-foreground/85 transition-colors"
                  aria-hidden
                >
                  <ArrowUpRight className="h-4 w-4" />
                </span>
              )}
            </div>
            {loading ? (
              <div className="flex items-end justify-between gap-3 min-h-[44px]">
                <div className="min-w-0 space-y-2">
                  <span className="block h-2.5 w-16 rounded-full bg-foreground/[0.08] animate-pulse" />
                  <span className="block h-5 w-20 rounded-md bg-foreground/[0.10] animate-pulse" />
                </div>
                <span className="h-7 w-[70px] rounded-md bg-foreground/[0.06] animate-pulse" />
              </div>
            ) : isUnlinked ? (
              <div className="flex items-end justify-between gap-3 min-h-[44px]">
                <div className="min-w-0">
                  <p
                    className="text-[10.5px] uppercase tracking-[0.12em]"
                    style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                  >
                    Not connected
                  </p>
                  <p className="text-[12.5px] text-muted-foreground mt-1 leading-snug">
                    No account linked for this client.
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <p
                    className="text-[10.5px] uppercase tracking-[0.12em]"
                    style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                  >
                    {h.label}
                  </p>
                  <p className="text-[22px] font-semibold tabular-nums text-foreground mt-1 leading-none">
                    {h.value}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {h.spark.length > 1 && (
                    <div style={{ color: s.color }}>
                      <MiniSparkline data={h.spark} width={70} height={28} />
                    </div>
                  )}
                </div>
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}
