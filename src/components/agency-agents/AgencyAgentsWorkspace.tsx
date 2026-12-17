// The /portal/agents page body: the AI agent's agency-level chats (no client; the agent asks which
// client when it needs one).
import { AgentChatPanel } from './AgentChatPanel'
import type { AgentViewer } from './chat-state'

export function AgencyAgentsWorkspace({ viewer, canWrite }: { viewer: AgentViewer; canWrite: boolean }) {
  return (
    <div className="flex h-[calc(100dvh-14rem)] min-h-[520px] flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <AgentChatPanel clientAccountId={null} viewer={viewer} canWrite={canWrite} />
    </div>
  )
}
