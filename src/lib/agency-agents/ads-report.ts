// Fixed, read-only Google Ads reports for the agent's `ads_report` tool (parity review
// 2026-12-12: the Ads agent couldn't read the account, so its monthly report was placeholders).
// Each report is one GAQL SELECT built here from a closed list; the agent never sends GAQL.

export const ADS_REPORTS = [
  'account_daily',
  'campaigns',
  'ad_groups',
  'keywords',
  'search_terms',
  'ads',
  'conversions_by_action',
  'change_history',
] as const
export type AdsReport = (typeof ADS_REPORTS)[number]

export const ADS_REPORT_HELP: Record<AdsReport, string> = {
  account_daily: 'account totals per day',
  campaigns: 'campaigns with budget and impression share',
  ad_groups: 'ad groups',
  keywords: 'keywords with match type and quality score',
  search_terms: 'search terms people typed',
  ads: 'ads with headlines, descriptions and final URLs',
  conversions_by_action: 'conversions split by conversion action',
  change_history: 'changes made in the account (last 30 days only)',
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

const PERF = [
  'metrics.cost_micros',
  'metrics.impressions',
  'metrics.clicks',
  'metrics.ctr',
  'metrics.average_cpc',
  'metrics.conversions',
  'metrics.conversions_value',
  'metrics.cost_per_conversion',
]

type Spec = { select: string[]; from: string; where?: string[]; order?: string; limited: boolean }

const SPECS: Record<AdsReport, Spec> = {
  account_daily: {
    select: ['segments.date', ...PERF, 'metrics.interactions'],
    from: 'customer',
    order: 'segments.date',
    limited: false,
  },
  campaigns: {
    select: [
      'campaign.id',
      'campaign.name',
      'campaign.status',
      'campaign.advertising_channel_type',
      'campaign_budget.amount_micros',
      ...PERF,
      'metrics.phone_calls',
      'metrics.search_impression_share',
      'metrics.search_budget_lost_impression_share',
      'metrics.search_rank_lost_impression_share',
    ],
    from: 'campaign',
    where: ['metrics.impressions > 0'],
    order: 'metrics.cost_micros DESC',
    limited: true,
  },
  ad_groups: {
    select: ['campaign.name', 'ad_group.id', 'ad_group.name', 'ad_group.status', ...PERF],
    from: 'ad_group',
    where: ['metrics.impressions > 0'],
    order: 'metrics.cost_micros DESC',
    limited: true,
  },
  keywords: {
    select: [
      'campaign.name',
      'ad_group.name',
      'ad_group_criterion.keyword.text',
      'ad_group_criterion.keyword.match_type',
      'ad_group_criterion.status',
      'ad_group_criterion.quality_info.quality_score',
      ...PERF,
    ],
    from: 'keyword_view',
    where: ['metrics.impressions > 0'],
    order: 'metrics.cost_micros DESC',
    limited: true,
  },
  search_terms: {
    select: ['search_term_view.search_term', 'search_term_view.status', 'campaign.name', 'ad_group.name', ...PERF],
    from: 'search_term_view',
    where: ['metrics.impressions > 0'],
    order: 'metrics.cost_micros DESC',
    limited: true,
  },
  ads: {
    select: [
      'campaign.name',
      'ad_group.name',
      'ad_group_ad.ad.id',
      'ad_group_ad.ad.type',
      'ad_group_ad.status',
      'ad_group_ad.ad.responsive_search_ad.headlines',
      'ad_group_ad.ad.responsive_search_ad.descriptions',
      'ad_group_ad.ad.final_urls',
      ...PERF,
    ],
    from: 'ad_group_ad',
    where: ['metrics.impressions > 0'],
    order: 'metrics.cost_micros DESC',
    limited: true,
  },
  conversions_by_action: {
    select: [
      'segments.conversion_action_name',
      'segments.conversion_action_category',
      'metrics.conversions',
      'metrics.all_conversions',
      'metrics.conversions_value',
    ],
    from: 'customer',
    order: 'metrics.conversions DESC',
    limited: true,
  },
  change_history: {
    select: [
      'change_event.change_date_time',
      'change_event.change_resource_type',
      'change_event.resource_change_operation',
      'change_event.changed_fields',
      'change_event.client_type',
      'change_event.user_email',
      'campaign.name',
    ],
    from: 'change_event',
    order: 'change_event.change_date_time DESC',
    limited: true,
  },
}

/** The GAQL for one report. Dates must already be checked (parseDateRange); they are checked again here. */
export function adsReportQuery(report: AdsReport, range: { startDate: string; endDate: string }, limit: number): string {
  const { startDate, endDate } = range
  if (!DAY_RE.test(startDate) || !DAY_RE.test(endDate)) throw new Error('Dates must be YYYY-MM-DD.')
  const spec = SPECS[report]
  const when =
    report === 'change_history'
      ? [`change_event.change_date_time >= '${startDate} 00:00:00'`, `change_event.change_date_time <= '${endDate} 23:59:59'`]
      : [`segments.date BETWEEN '${startDate}' AND '${endDate}'`]
  const lines = [`SELECT ${spec.select.join(', ')}`, `FROM ${spec.from}`, `WHERE ${[...when, ...(spec.where ?? [])].join(' AND ')}`]
  if (spec.order) lines.push(`ORDER BY ${spec.order}`)
  if (spec.limited) lines.push(`LIMIT ${Math.max(1, Math.floor(limit))}`)
  return lines.join('\n')
}

/** Metrics Google returns in micros under a name without "Micros". */
const MICROS_NAMED = new Set(['averageCpc', 'costPerConversion', 'averageCpm', 'averageCost', 'costPerAllConversions'])

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
const money = (v: unknown) => Math.round((Number(v) / 1e6) * 100) / 100
const numeric = (v: unknown) => (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v)

/** One API row as flat `resource.field` keys (snake_case, as in GAQL); micros become money, arrays become text. */
export function flattenAdsRow(raw: unknown): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {}
  const walk = (v: unknown, path: string[]) => {
    if (Array.isArray(v)) {
      out[path.map(snake).join('.')] = v
        .map((x) => (x && typeof x === 'object' && 'text' in x ? String((x as { text: unknown }).text) : String(x)))
        .join(' | ')
      return
    }
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, [...path, k])
      return
    }
    const last = path[path.length - 1] ?? ''
    if (last.endsWith('Micros')) {
      out[[...path.slice(0, -1), last.slice(0, -'Micros'.length)].map(snake).join('.')] = money(v)
    } else if (path[0] === 'metrics' && MICROS_NAMED.has(last)) {
      out[path.map(snake).join('.')] = money(v)
    } else {
      out[path.map(snake).join('.')] = path[0] === 'metrics' ? (numeric(v) as number) : (v as string | number | boolean | null)
    }
  }
  walk(raw, [])
  return out
}
