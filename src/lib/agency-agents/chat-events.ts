// What an agent chat's browser stream carries: a few small events condensed from the sidecar's
// frames. Client components import this file, so it stays free of prisma and server-only modules.

export type ChatEvent =
  | { type: 'snapshot'; status: string; content: string }
  | { type: 'status'; text: string }
  | { type: 'text'; text: string }
  | { type: 'done'; messageId: string }
  | { type: 'error'; message: string }

/** The broadcaster channel one chat's events go out on. */
export function chatChannel(chatId: string): string {
  return `agent-chat:${chatId}`
}

const MCP_PREFIX = 'mcp__agency-agents__'

/** The status line shown while the agent uses a tool. Tools not listed show nothing. */
export const TOOL_STATUS: Record<string, string> = {
  list_clients: 'Looking at your clients…',
  get_client: "Reading the client's Brain…",
  get_client_analytics: 'Checking analytics…',
  get_rankings: 'Checking rankings…',
  list_tasks: 'Checking tasks…',
  list_past_work: 'Checking past work…',
  gbp_read: 'Reading the Business Profile…',
  gsc_query: 'Checking Search Console…',
  ga4_report: 'Checking Google Analytics…',
  drive_list: 'Looking in Drive…',
  drive_read: 'Reading a Drive file…',
  keyword_data: 'Looking up keyword data…',
  serp_check: 'Checking live search results…',
  propose_deliverable: 'Saving a draft…',
  propose_brain_update: 'Suggesting a Brain update…',
  propose_task: 'Suggesting a task…',
  WebSearch: 'Searching the web…',
  WebFetch: 'Reading a web page…',
  Write: 'Writing a file…',
  Skill: 'Using a skill…',
}

export const WAITING_STATUS = 'Waiting for a free slot…'

type Block = { type?: unknown; text?: unknown; name?: unknown }

/**
 * One sidecar frame as a chat event, or null when it shows nothing. An assistant frame gives its
 * text when it has any, else the status of its first known tool call. Control frames (`started`,
 * `ping`, `dequeued`, `done`, `error`) and Claude's `result`, `user` and `system` frames give null:
 * the run's end is broadcast by the worker, never relayed from a frame.
 */
export function condenseFrame(frame: unknown): ChatEvent | null {
  if (!frame || typeof frame !== 'object') return null
  const f = frame as { type?: unknown; message?: unknown }
  if (f.type === 'queued') return { type: 'status', text: WAITING_STATUS }
  if (f.type !== 'assistant') return null

  const content = (f.message as { content?: unknown } | null | undefined)?.content
  if (!Array.isArray(content)) return null
  const blocks = content.filter((b): b is Block => !!b && typeof b === 'object')

  const text = blocks
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string)
    .join('')
  if (text) return { type: 'text', text }

  for (const b of blocks) {
    if (b.type !== 'tool_use' || typeof b.name !== 'string') continue
    const name = b.name.startsWith(MCP_PREFIX) ? b.name.slice(MCP_PREFIX.length) : b.name
    const status = Object.prototype.hasOwnProperty.call(TOOL_STATUS, name) ? TOOL_STATUS[name] : undefined
    if (status) return { type: 'status', text: status }
  }
  return null
}

/** The public text of a stopped run (the run's own catch, and Stop for a reply that isn't running here). */
export const RUN_STOPPED = 'Stopped.'
