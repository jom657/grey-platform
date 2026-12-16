// The team agent MCP described for people: the API docs page in Settings renders this. Built from the
// real tool definitions (TEAM_TOOL_GROUPS), so names, texts and arguments are always the live ones.
import { z } from 'zod'
import type { AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import { TEAM_TOOL_GROUPS } from './tool-groups'

export type ToolParamDoc = { name: string; type: string; required: boolean; description: string }
export type ToolDoc = { name: string; description: string; params: ToolParamDoc[] }
export type ToolGroupDoc = { key: string; title: string; description: string; tools: ToolDoc[] }

type Json = {
  type?: string
  enum?: unknown[]
  const?: unknown
  items?: Json
  anyOf?: Json[]
  maxLength?: number
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  description?: string
}

const n = (v: number) => v.toLocaleString('en-US')

/** "text", "one of: a, b", "list of text": plain words for a JSON schema type. */
function typeText(j: Json): string {
  if (j.enum) return `one of: ${j.enum.map(String).join(', ')}`
  if (j.const !== undefined) return String(j.const)
  if (j.anyOf) {
    const parts = j.anyOf.filter((x) => x.type !== 'null').map(typeText)
    return [...new Set(parts), ...(j.anyOf.some((x) => x.type === 'null') ? ['null'] : [])].join(' or ')
  }
  if (j.type === 'array') return `list of ${j.items?.enum ? typeText(j.items).replace('one of: ', '') : typeText(j.items ?? {})}`
  if (j.type === 'string') return 'text'
  if (j.type === 'integer' || j.type === 'number') return 'number'
  if (j.type === 'boolean') return 'true or false'
  return 'object'
}

/** The size limits worth telling a person, e.g. "Up to 200 characters." */
function limitText(j: Json): string {
  const inner = j.anyOf?.find((x) => x.type !== 'null') ?? j
  const out: string[] = []
  if (inner.maxLength !== undefined) out.push(`Up to ${n(inner.maxLength)} characters.`)
  if (inner.maxItems !== undefined) out.push(`Up to ${n(inner.maxItems)} items.`)
  // A whole number's schema carries the safe-integer bounds; those say nothing to a reader.
  if (inner.maximum !== undefined && inner.maximum < Number.MAX_SAFE_INTEGER) out.push(`At most ${n(inner.maximum)}.`)
  return out.join(' ')
}

function describeParams(shape: z.ZodRawShape): ToolParamDoc[] {
  const schema = z.toJSONSchema(z.object(shape), { io: 'input', unrepresentable: 'any' }) as {
    properties?: Record<string, Json>
    required?: string[]
  }
  const required = new Set(schema.required ?? [])
  return Object.entries(schema.properties ?? {}).map(([name, j]) => {
    const text = (j.description ?? '').trim()
    return {
      name,
      type: typeText(j),
      required: required.has(name),
      description: [text && !/[.!?]$/.test(text) ? `${text}.` : text, limitText(j)].filter(Boolean).join(' '),
    }
  })
}

/** Every group with its tools, in the order the server registers them. Runs no tool and reads nothing. */
export function describeTeamTools(): ToolGroupDoc[] {
  return TEAM_TOOL_GROUPS.map((group) => {
    const tools: ToolDoc[] = []
    const recorder = {
      tool: (name: string, description: string, shape: z.ZodRawShape) => {
        tools.push({ name, description, params: describeParams(shape) })
      },
    } as unknown as AgentToolServer
    // Registering only stores handlers; none is called here, so the key is a placeholder.
    group.register(recorder, { key: { id: '', name: '', agencyIds: [], createdById: '' } }, { baseUrl: '' })
    return { key: group.key, title: group.title, description: group.description, tools }
  })
}
