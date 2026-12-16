import { tenantDb } from '@/lib/tenant/db'
import { normalizeExternalId } from '@/lib/platform/data-source-ids'
import { ClientLoginError } from '@/lib/platform/client-login'
import { AgencyConnectionError } from '@/lib/agencies/connections'
import { SourceAccessError, FetchQuotaError, type SourceKind, type SourceRow } from '@/lib/analytics-store/fetch/types'
import { Ga4QuotaExhaustedError } from '@/lib/analytics-store/fetch/rate-limit'
import { AdsQuotaPausedError } from '@/lib/lsa/ads-api'

export type LiveService = 'GOOGLE_GBP' | 'GOOGLE_GSC' | 'GOOGLE_GA' | 'GOOGLE_ADS'

export const LIVE_LABEL: Record<LiveService, string> = {
  GOOGLE_GBP: 'Business Profile',
  GOOGLE_GSC: 'Search Console',
  GOOGLE_GA: 'Google Analytics',
  GOOGLE_ADS: 'Google Ads',
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86_400_000

function validDay(d: string): boolean {
  if (!DAY_RE.test(d)) return false
  const t = new Date(`${d}T00:00:00Z`).getTime()
  // An impossible month such as 13 is an Invalid Date, which has no ISO string.
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d
}

/** Checks a YYYY-MM-DD range: both dates real, start <= end, end not after today (UTC), at most `maxDays` days (inclusive). */
export function parseDateRange(
  startDate: string,
  endDate: string,
  opts: { maxDays: number; today?: Date },
): { startDate: string; endDate: string } | { error: string } {
  if (!validDay(startDate) || !validDay(endDate)) return { error: 'Dates must be YYYY-MM-DD.' }
  if (startDate > endDate) return { error: 'The start date must be on or before the end date.' }
  const today = (opts.today ?? new Date()).toISOString().slice(0, 10)
  if (endDate > today) return { error: "The end date can't be in the future." }
  const days = (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / DAY_MS + 1
  if (days > opts.maxDays) return { error: `The range can be at most ${opts.maxDays} days.` }
  return { startDate, endDate }
}

/** Readable text for a login, access or quota error from a live read; null means some other error (the caller rethrows). */
export function loginRefusal(service: LiveService, err: unknown): string | null {
  const label = LIVE_LABEL[service]
  const reconnect = `The ${label} login for this client needs to be reconnected.`
  if (err instanceof ClientLoginError) {
    if (err.code === 'feature_off') return `${service === 'GOOGLE_GBP' ? 'Business Profile' : 'Analytics'} is off for this agency.`
    if (err.code === 'not_connected') return `${label} isn't connected for this client yet.`
    return reconnect
  }
  if (err instanceof AgencyConnectionError) return reconnect
  if (err instanceof SourceAccessError) return `The connected login can't read this client's ${label}. Check its access.`
  if (err instanceof FetchQuotaError || err instanceof Ga4QuotaExhaustedError || err instanceof AdsQuotaPausedError) return `${label} is busy right now. Try again later.`
  return null
}

/**
 * The client's active, unreleased sources of one service, oldest first, through tenantDb(agencyId).
 * Mapping to SourceRow: ClientDataSourceId.service -> kind, analyticsKey -> sourceId, agencyId and clientAccountId from the arguments.
 */
export async function clientSources(agencyId: string, clientAccountId: string, service: SourceKind): Promise<SourceRow[]> {
  const rows = await tenantDb(agencyId).clientDataSourceId.findMany({
    where: { service, active: true, releasedAt: null, dataSource: { clientAccountId } },
    select: { analyticsKey: true, service: true, externalId: true, timeZone: true, currency: true, active: true, linkStatus: true },
    orderBy: { createdAt: 'asc' },
  })
  return rows.map((r) => ({
    sourceId: r.analyticsKey,
    clientAccountId,
    agencyId,
    kind: r.service as SourceKind,
    externalId: r.externalId,
    timeZone: r.timeZone,
    currency: r.currency,
    active: r.active,
    linkStatus: r.linkStatus,
  }))
}

const PICK_NOUN: Record<LiveService, string> = {
  GOOGLE_GSC: 'Search Console site',
  GOOGLE_GA: 'Google Analytics property',
  GOOGLE_GBP: 'Business Profile',
  GOOGLE_ADS: 'Google Ads account',
}

/** The first source by default, or the one `wanted` names (normalized like stored ids); an id that is not the client's is refused. */
export function pickSource(sources: SourceRow[], service: LiveService, wanted: string | undefined): SourceRow | { error: string } {
  if (!sources.length) return { error: `${LIVE_LABEL[service]} isn't connected for this client yet.` }
  if (wanted === undefined || wanted.trim() === '') return sources[0]
  const id = normalizeExternalId(service, wanted)
  return sources.find((s) => s.externalId === id) ?? { error: `That ${PICK_NOUN[service]} isn't one of this client's.` }
}
