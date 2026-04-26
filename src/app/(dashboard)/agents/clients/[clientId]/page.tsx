import { getClient } from '@/actions/agents/clients'
import { getMemories } from '@/actions/agents/memories'
import { getClientActivity } from '@/actions/agents/activity'
import { getOrCreateClientAssistant } from '@/actions/agents/assistant'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import {
  Settings, Bot, BookOpen, MessageSquare, Brain, Library,
  Activity, Plus, ArrowRight, Sparkles, ExternalLink,
} from 'lucide-react'
import { MemoryList } from '@/components/agents/MemoryList'
import { ActivityFeed } from '@/components/agents/ActivityFeed'
import { ClientAssistantPanel } from '@/components/agents/ClientAssistantPanel'
import prisma from '@/lib/prisma'

export const dynamic = 'force-dynamic'

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params

  const [client, memories, activity, contentCount, assistantData] = await Promise.all([
    getClient(clientId),
    getMemories(clientId),
    getClientActivity(clientId, 20),
    prisma.contentOutput.count({ where: { clientId } }).catch(() => 0),
    getOrCreateClientAssistant(clientId).catch(() => null),
  ])

  if (!client) notFound()

  const activeMemories = memories.filter((m) => m.active).length

  const stats = [
    {
      icon: Bot,
      label: 'Agents',
      count: client.agents.filter((a) => !a.isBuiltIn).length,
      href: `/agents/clients/${clientId}/agents/new`,
      color: '#7c3aed',
      bg: 'rgba(124,58,237,0.12)',
    },
    {
      icon: BookOpen,
      label: 'KB Docs',
      count: client._count.documents,
      href: `/agents/clients/${clientId}/knowledge`,
      color: '#0ea5e9',
      bg: 'rgba(14,165,233,0.12)',
    },
    {
      icon: MessageSquare,
      label: 'Conversations',
      count: client._count.conversations,
      href: `/agents/clients/${clientId}/conversations`,
      color: '#10b981',
      bg: 'rgba(16,185,129,0.12)',
    },
    {
      icon: Library,
      label: 'Content',
      count: contentCount,
      href: `/agents/clients/${clientId}/content`,
      color: '#f59e0b',
      bg: 'rgba(245,158,11,0.12)',
    },
    {
      icon: Brain,
      label: 'Memories',
      count: activeMemories,
      href: null,
      color: '#ec4899',
      bg: 'rgba(236,72,153,0.12)',
    },
  ]

  // Filter user-created agents (exclude built-in assistant)
  const userAgents = client.agents.filter((a) => !a.isBuiltIn)

  return (
    <div className="min-h-screen" style={{ background: '#09090b' }}>
      {/* Hero header */}
      <div
        className="relative px-8 pt-8 pb-6 overflow-hidden"
        style={{
          background: 'linear-gradient(135deg, rgba(124,58,237,0.08) 0%, rgba(79,70,229,0.05) 50%, transparent 100%)',
          borderBottom: '1px solid rgba(255,255,255,0.06)',
        }}
      >
        {/* Subtle radial glow */}
        <div
          className="absolute top-0 left-0 w-[500px] h-[200px] pointer-events-none"
          style={{
            background: 'radial-gradient(ellipse at top left, rgba(124,58,237,0.12) 0%, transparent 70%)',
          }}
        />

        <div className="relative flex items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            {/* Avatar */}
            <div
              className="w-14 h-14 rounded-2xl flex items-center justify-center text-2xl font-bold shrink-0"
              style={{
                background: 'linear-gradient(135deg, rgba(124,58,237,0.3), rgba(79,70,229,0.2))',
                border: '1px solid rgba(124,58,237,0.3)',
              }}
            >
              {client.name.charAt(0).toUpperCase()}
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight">{client.name}</h1>
              {client.slogan && (
                <p className="text-sm text-white/40 mt-0.5">{client.slogan}</p>
              )}
              {client.websiteUrl && (
                <a
                  href={client.websiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-xs text-violet-400/70 hover:text-violet-400 mt-1 transition-colors"
                >
                  <ExternalLink className="w-3 h-3" />
                  {client.websiteUrl.replace(/^https?:\/\//, '')}
                </a>
              )}
            </div>
          </div>

          <Button
            asChild
            variant="outline"
            size="sm"
            className="shrink-0 border-white/10 bg-white/05 text-white/70 hover:text-white hover:bg-white/10"
          >
            <Link href={`/agents/clients/${clientId}/settings`}>
              <Settings className="w-4 h-4 mr-2" />
              Settings
            </Link>
          </Button>
        </div>
      </div>

      <div className="px-8 py-6 space-y-8">
        {/* Stats row */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {stats.map(({ icon: Icon, label, count, href, color, bg }) => {
            const card = (
              <div
                className="rounded-2xl p-4 transition-all duration-200 group relative overflow-hidden"
                style={{
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px solid rgba(255,255,255,0.07)',
                }}
              >
                <div
                  className="w-8 h-8 rounded-xl flex items-center justify-center mb-3"
                  style={{ background: bg }}
                >
                  <Icon className="w-4 h-4" style={{ color }} />
                </div>
                <p className="text-2xl font-bold text-white">{count}</p>
                <p className="text-xs text-white/40 mt-0.5">{label}</p>
                {href && (
                  <ArrowRight
                    className="w-3.5 h-3.5 absolute top-4 right-4 opacity-0 group-hover:opacity-40 transition-opacity"
                    style={{ color }}
                  />
                )}
              </div>
            )
            return href ? (
              <Link key={label} href={href} className="hover:scale-[1.02] transition-transform duration-200">
                {card}
              </Link>
            ) : (
              <div key={label}>{card}</div>
            )
          })}
        </div>

        {/* Main content grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Agents section */}
          <div className="lg:col-span-2 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white/80 flex items-center gap-2">
                <Bot className="w-4 h-4 text-violet-400" />
                Agents
              </h2>
              <Button
                asChild
                size="sm"
                variant="outline"
                className="h-7 text-xs border-white/10 bg-white/03 text-white/50 hover:text-white hover:bg-white/08"
              >
                <Link href={`/agents/clients/${clientId}/agents/new`}>
                  <Plus className="w-3 h-3 mr-1" />
                  New Agent
                </Link>
              </Button>
            </div>

            {userAgents.length === 0 ? (
              <div
                className="rounded-2xl p-10 text-center"
                style={{
                  background: 'rgba(255,255,255,0.02)',
                  border: '1px dashed rgba(255,255,255,0.08)',
                }}
              >
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto mb-3"
                  style={{ background: 'rgba(124,58,237,0.15)' }}
                >
                  <Bot className="w-6 h-6 text-violet-400" />
                </div>
                <p className="text-sm text-white/40 mb-4">No agents yet for this client</p>
                <Button
                  asChild
                  size="sm"
                  className="bg-violet-600 hover:bg-violet-500 text-white"
                >
                  <Link href={`/agents/clients/${clientId}/agents/new`}>Create first agent</Link>
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {userAgents.map((agent) => (
                  <Link
                    key={agent.id}
                    href={`/agents/clients/${clientId}/agents/${agent.id}`}
                    className="group block"
                  >
                    <div
                      className="rounded-2xl p-4 transition-all duration-200 hover:scale-[1.02]"
                      style={{
                        background: 'rgba(255,255,255,0.03)',
                        border: '1px solid rgba(255,255,255,0.07)',
                      }}
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className="w-9 h-9 rounded-xl flex items-center justify-center text-lg shrink-0"
                          style={{ background: 'rgba(124,58,237,0.15)' }}
                        >
                          {agent.avatarEmoji ?? '🤖'}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-white group-hover:text-violet-300 transition-colors truncate">
                            {agent.name}
                          </p>
                          <p className="text-xs text-white/40 truncate mt-0.5">{agent.role}</p>
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-white/20 group-hover:text-violet-400 transition-colors shrink-0 mt-1" />
                      </div>

                      <div className="flex gap-1.5 mt-3">
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-medium"
                          style={{ background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.4)' }}
                        >
                          {agent.provider}
                        </span>
                        {agent.enableRag && (
                          <span
                            className="px-2 py-0.5 rounded-full text-[10px] font-medium"
                            style={{ background: 'rgba(14,165,233,0.12)', color: '#38bdf8' }}
                          >
                            RAG
                          </span>
                        )}
                        {agent.enableMemory && (
                          <span
                            className="px-2 py-0.5 rounded-full text-[10px] font-medium"
                            style={{ background: 'rgba(236,72,153,0.12)', color: '#f472b6' }}
                          >
                            Memory
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                ))}

                {/* Add agent card */}
                <Link
                  href={`/agents/clients/${clientId}/agents/new`}
                  className="group"
                >
                  <div
                    className="rounded-2xl p-4 flex items-center justify-center gap-2 h-full min-h-[90px] transition-all duration-200 hover:scale-[1.02]"
                    style={{
                      background: 'transparent',
                      border: '1px dashed rgba(255,255,255,0.08)',
                    }}
                  >
                    <Plus className="w-4 h-4 text-white/20 group-hover:text-violet-400 transition-colors" />
                    <span className="text-xs text-white/20 group-hover:text-violet-400 transition-colors font-medium">
                      Add agent
                    </span>
                  </div>
                </Link>
              </div>
            )}

            {/* Quick links */}
            <div className="grid grid-cols-3 gap-2 mt-2">
              {[
                { label: 'Knowledge Base', href: `/agents/clients/${clientId}/knowledge`, icon: BookOpen, color: '#0ea5e9' },
                { label: 'Content Library', href: `/agents/clients/${clientId}/content`, icon: Library, color: '#f59e0b' },
                { label: 'Conversations', href: `/agents/clients/${clientId}/conversations`, icon: MessageSquare, color: '#10b981' },
              ].map(({ label, href, icon: Icon, color }) => (
                <Link
                  key={label}
                  href={href}
                  className="group flex items-center gap-2 px-3 py-2.5 rounded-xl transition-all hover:scale-[1.02]"
                  style={{
                    background: 'rgba(255,255,255,0.02)',
                    border: '1px solid rgba(255,255,255,0.06)',
                  }}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" style={{ color }} />
                  <span className="text-xs text-white/40 group-hover:text-white/70 transition-colors font-medium truncate">
                    {label}
                  </span>
                </Link>
              ))}
            </div>
          </div>

          {/* Activity feed */}
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-white/80 flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-400" />
              Recent Activity
            </h2>
            <div
              className="rounded-2xl p-4"
              style={{
                background: 'rgba(255,255,255,0.02)',
                border: '1px solid rgba(255,255,255,0.06)',
              }}
            >
              <ActivityFeed events={activity} />
            </div>
          </div>
        </div>

        {/* Memory section */}
        <div
          className="rounded-2xl p-5"
          style={{
            background: 'rgba(255,255,255,0.02)',
            border: '1px solid rgba(255,255,255,0.06)',
          }}
        >
          <div className="flex items-center gap-2 mb-1">
            <Brain className="w-4 h-4 text-pink-400" />
            <h2 className="text-base font-semibold text-white/80">Memory</h2>
            {activeMemories > 0 && (
              <span
                className="ml-1 px-2 py-0.5 rounded-full text-[10px] font-semibold"
                style={{ background: 'rgba(236,72,153,0.15)', color: '#f472b6' }}
              >
                {activeMemories} active
              </span>
            )}
          </div>
          <p className="text-xs text-white/30 mb-4">
            Automatically extracted after conversations and injected into every agent&apos;s context.
          </p>
          <MemoryList clientId={clientId} initialMemories={memories} />
        </div>
      </div>

      {/* Floating Client Assistant */}
      {assistantData && (
        <ClientAssistantPanel
          clientId={clientId}
          agent={assistantData.agent}
          conversationId={assistantData.conversation.id}
          initialMessages={assistantData.conversation.messages}
        />
      )}
    </div>
  )
}
