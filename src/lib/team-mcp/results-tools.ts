// Team agent MCP results tools (Task 2): the in-app agents' read tools for analytics, rankings,
// Business Profile, Search Console, GA4, Google Ads and past work, borrowed through an adapter.
// The borrowed tools close over one agency, so each call registers them against a collecting
// server with that call's agency and client, and runs the one handler it needs. Scope first:
// assertAgency, then assertClient, before the inner handler can read anything.
import { z } from 'zod'
import { registerAgentAdsTools } from '@/lib/agency-agents/mcp/ads-tools'
import { registerAgentDataTools } from '@/lib/agency-agents/mcp/data-tools'
import { registerAgentGoogleTools } from '@/lib/agency-agents/mcp/google-tools'
import { err, type AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import type { RunContext } from '@/lib/agency-agents/run-context'
import { assertAgency, assertClient, type TeamContext } from './context'
import { OUTSIDER_TEXT } from './descriptions'
import { withLogCategory } from './log-category'

type ToolResult = { content?: { type: string; text?: string }[]; isError?: boolean }
type Borrowed = {
  description: string
  shape: Record<string, z.ZodTypeAny>
  handler: (args: Record<string, unknown>) => Promise<ToolResult>
}

const TOOL_NAMES = ['ads_report', 'ga4_report', 'gbp_read', 'get_client_analytics', 'get_rankings', 'gsc_query', 'list_past_work'] as const

// Tools that return text people or websites wrote (reviews, search queries).
const OUTSIDER_TOOLS = new Set(['gbp_read', 'gsc_query'])

const ANALYTICS_DESCRIPTION =
  "A client's results: leads, spend, Search Console clicks, website sessions and Business Profile actions, with the change from the period before. Use window, or startDate and endDate for a period such as last month. A value of not_connected or not_available means there is no number: say so, never call it zero. not_available means the platform doesn't fetch that number yet (retrying won't help). no_recent_data means nothing came in lately. A whole result of state unavailable has a reason: not connected, or it couldn't be read just now (try again later). None of these is zero."

// The in-app agents can save a CSV to their working folder; this endpoint can't.
const EXPORT_DESCRIPTION = /,? or exportCsv for up to [\d,]+ rows saved to \.\/in\/ as CSV/g
const EXPORT_NOTE = /, or with exportCsv for the full list/g

function collect(runCtx: RunContext): Map<string, Borrowed> {
  const found = new Map<string, Borrowed>()
  const collector = {
    tool: (name: string, description: string, shape: Record<string, z.ZodTypeAny>, handler: Borrowed['handler']) => {
      found.set(name, { description, shape, handler })
    },
  } as unknown as AgentToolServer
  registerAgentDataTools(collector, runCtx)
  registerAgentGoogleTools(collector, runCtx)
  registerAgentAdsTools(collector, runCtx)
  return found
}

/** Our own team's key: the borrowed tools read at the TEAM level, so list_past_work has both levels. */
function runContextFor(agency: { id: string; name: string; kind: string }, clientId: string | null): RunContext {
  return { token: { agencyId: agency.id, clientAccountId: clientId, chatId: 'team-mcp', agentKey: 'assistant', access: 'TEAM', exp: 0 }, agency }
}

function cleanResult(r: ToolResult): ToolResult {
  if (!r.content) return r
  return { ...r, content: r.content.map((c) => (c.type === 'text' && typeof c.text === 'string' ? { ...c, text: c.text.replace(EXPORT_NOTE, '') } : c)) }
}

export function registerTeamResultsTools(server: AgentToolServer, ctx: TeamContext): void {
  const shapes = collect(runContextFor({ id: '', name: '', kind: '' }, null))
  for (const name of TOOL_NAMES) {
    const borrowed = shapes.get(name)
    if (!borrowed) throw new Error(`results tool ${name} is missing`)
    const { clientAccountId: _c, exportCsv: _e, ...rest } = borrowed.shape
    void _c
    void _e
    const shape = {
      agencyId: z.string().describe('Agency id, from list_agencies or find_client'),
      clientId: z.string().describe('Client id, from list_clients or find_client'),
      ...rest,
    }
    const base = name === 'get_client_analytics' ? ANALYTICS_DESCRIPTION : borrowed.description.replace(EXPORT_DESCRIPTION, '')
    const description = OUTSIDER_TOOLS.has(name) ? `${base} ${OUTSIDER_TEXT}` : base
    const handler = async (args: Record<string, unknown>): Promise<ToolResult> => {
      const agencyId = args.agencyId as string
      const clientId = args.clientId as string
      const agency = await assertAgency(ctx, agencyId)
      if ('error' in agency) return err(agency.error)
      const client = await assertClient(ctx, agencyId, clientId)
      if ('error' in client) return err(client.error)
      const inner = collect(runContextFor(agency, client.id)).get(name)
      if (!inner) throw new Error(`results tool ${name} is missing`)
      // exportCsv is never passed on, whatever the caller sent.
      const { agencyId: _a, clientId: _i, exportCsv: _x, ...innerArgs } = args
      void _a
      void _i
      void _x
      const result = cleanResult(await inner.handler({ ...innerArgs, clientAccountId: client.id }))
      // The text may carry provider wording or the client's own: the call log keeps one fixed category.
      return result.isError ? withLogCategory(result, 'results_refused') : result
    }
    server.tool(name, description, shape, handler as never)
  }
}
