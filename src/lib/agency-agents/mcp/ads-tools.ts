import { z } from 'zod'
import { CLIENT_SCOPE_REFUSAL, assertClientInScope, type RunContext } from '@/lib/agency-agents/run-context'
import { FetchHttpError } from '@/lib/analytics-store/fetch/types'
import { FetchSession } from '@/lib/analytics-store/fetch/session'
import { adsSearch } from '@/lib/analytics-store/fetch/ads-http'
import { resolveFetchLogin } from '@/lib/analytics-store/fetch/login'
import { ADS_REPORTS, ADS_REPORT_HELP, adsReportQuery, flattenAdsRow } from '@/lib/agency-agents/ads-report'
import { err, fileResult, fitRows, ok, toCsv, type AgentToolServer } from './tool-kit'
import { clientSources, loginRefusal, parseDateRange, pickSource } from './live-kit'

const ADS_MAX_DAYS = 548
const CHANGE_HISTORY_DAYS = 30
const ADS_EXPORT_ROWS = 10_000
const ADS_CUT_NOTE = 'More rows exist than fit in this result. Ask again with a smaller limit, or with exportCsv for the full list.'
const DAY_MS = 86_400_000

const reportList = ADS_REPORTS.map((r) => `${r} (${ADS_REPORT_HELP[r]})`).join(', ')

export function registerAgentAdsTools(server: AgentToolServer, ctx: RunContext): void {
  const agencyId = ctx.token.agencyId

  server.tool(
    'ads_report',
    `Live Google Ads data for a client's account over a date range. Reports: ${reportList}. Money is in the account's currency (cost, average_cpc, cost_per_conversion, budget amount), already converted from micros. Up to 250 rows inline (largest spend first), or exportCsv for up to 10,000 rows saved to ./in/ as CSV.`,
    {
      clientAccountId: z.string().min(1).max(64),
      customerId: z.string().min(1).max(32).optional().describe('Which Google Ads account, when the client has several'),
      report: z.enum(ADS_REPORTS).describe('Which report'),
      startDate: z.string().describe('First day, YYYY-MM-DD'),
      endDate: z.string().describe('Last day, YYYY-MM-DD; not in the future'),
      limit: z.number().int().min(1).max(250).default(100).describe('How many rows; 100 when left out'),
      exportCsv: z.boolean().optional(),
    },
    async (args) => {
      const scope = await assertClientInScope(ctx, args.clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)

      const range = parseDateRange(args.startDate, args.endDate, { maxDays: ADS_MAX_DAYS })
      if ('error' in range) return err(range.error)
      if (args.report === 'change_history') {
        const oldest = new Date(Date.now() - (CHANGE_HISTORY_DAYS - 1) * DAY_MS).toISOString().slice(0, 10)
        if (range.startDate < oldest) return err(`Google Ads keeps change history for the last ${CHANGE_HISTORY_DAYS} days only. Start on or after ${oldest}.`)
      }

      const sources = await clientSources(agencyId, scope.id, 'GOOGLE_ADS')
      const picked = pickSource(sources, 'GOOGLE_ADS', args.customerId)
      if ('error' in picked) return err(picked.error)

      const exporting = args.exportCsv === true
      const limit = exporting ? ADS_EXPORT_ROWS : (args.limit ?? 100)

      let raw: unknown[]
      try {
        const login = await resolveFetchLogin(picked)
        raw = await adsSearch(new FetchSession(picked, login), picked.externalId, adsReportQuery(args.report, range, limit))
      } catch (e) {
        const text = loginRefusal('GOOGLE_ADS', e)
        if (text) return err(text)
        if (e instanceof FetchHttpError && e.status === 400) {
          return err(e.reason ? `Google Ads rejected the report: ${e.reason.slice(0, 200)}` : 'Google Ads rejected the report.')
        }
        throw e
      }

      const rows = raw.map(flattenAdsRow)
      const account = picked.externalId
      const currency = picked.currency ?? null
      if (exporting) {
        const name = `google-ads-${args.report.replace(/_/g, '-')}-${range.startDate}-to-${range.endDate}.csv`
        const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))]
        const csv = toCsv(columns, rows.map((r) => columns.map((c) => { const v = r[c]; return typeof v === 'boolean' ? String(v) : (v ?? '') })))
        const more = rows.length >= ADS_EXPORT_ROWS
        return fileResult(
          `Google Ads ${args.report}: ${rows.length} rows for account ${account}, ${range.startDate} to ${range.endDate}. Saved as CSV in ./in/.` +
            (more ? ' The list may be longer; narrow the dates for the rest.' : ''),
          [{ name, mimeType: 'text/csv', bytes: Buffer.from(csv, 'utf8') }],
          { account, currency, report: args.report, rows: rows.length, file: name, preview: rows.slice(0, 10) },
        )
      }

      const build = (kept: typeof rows, marker: boolean) => ({
        account,
        currency,
        report: args.report,
        startDate: range.startDate,
        endDate: range.endDate,
        rows: kept,
        ...(marker || rows.length >= limit ? { truncated: ADS_CUT_NOTE } : {}),
      })
      const { kept, cut } = fitRows(rows, (k) => build(k, true))
      return ok(build(kept, cut))
    },
  )
}
