// JSON-Schema-compatible parameter shape (subset; matches what Anthropic + OpenAI accept)
export interface JsonSchema {
  type: 'object'
  properties: Record<string, {
    type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object'
    description?: string
    enum?: readonly string[]
    items?: { type: string }
    default?: unknown
  }>
  required?: string[]
}

import type { UsageOrigin } from '@prisma/client'

export interface ToolContext {
  conversationId: string
  clientId: string
  agentId: string
  userId: string
  origin: UsageOrigin
}

export interface ToolSourceLink {
  title: string
  url?: string
}

export interface ToolExecutionResult {
  // Concise, model-readable summary that gets fed back as tool_result content
  summary: string
  // Optional structured data the UI can render
  data?: unknown
  // Optional source citations (e.g., KB titles, web URLs)
  sources?: ToolSourceLink[]
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: JsonSchema
  // Whether the user must explicitly approve before this tool runs
  requiresConfirm: boolean
  // Whether running this tool should escalate to a stronger model (e.g. mutating tools)
  escalate?: boolean
  handler: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolExecutionResult>
}

export interface ProposedToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}
