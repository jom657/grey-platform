import { getClient } from '@/actions/agents/clients'
import { getMemories } from '@/actions/agents/memories'
import { getClientActivity } from '@/actions/agents/activity'
import { getContentOutputs } from '@/actions/agents/content'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Settings, Bot, BookOpen, MessageSquare, Brain, Library, Activity } from 'lucide-react'
import { MemoryList } from '@/components/agents/MemoryList'
import { ActivityFeed } from '@/components/agents/ActivityFeed'

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  const [client, memories, activity, contentOutputs] = await Promise.all([
    getClient(clientId),
    getMemories(clientId),
    getClientActivity(clientId, 20),
    getContentOutputs(clientId, { limit: 1 }),
  ])
  if (!client) notFound()

  const contentCount = await (async () => {
    try {
      const { default: prisma } = await import('@/lib/prisma')
      return prisma.contentOutput.count({ where: { clientId } })
    } catch { return 0 }
  })()

  const stats = [
    { icon: Bot, label: 'Agents', count: client.agents.length, href: `/agents/clients/${clientId}/agents/new` },
    { icon: BookOpen, label: 'KB Docs', count: client._count.documents, href: `/agents/clients/${clientId}/knowledge` },
    { icon: MessageSquare, label: 'Conversations', count: client._count.conversations, href: `/agents/clients/${clientId}/conversations` },
    { icon: Library, label: 'Content', count: contentCount, href: `/agents/clients/${clientId}/content` },
    { icon: Brain, label: 'Memories', count: memories.filter((m) => m.active).length, href: null },
  ]

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">{client.name}</h1>
          {client.slogan && <p className="text-muted-foreground">{client.slogan}</p>}
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href={`/agents/clients/${clientId}/settings`}>
            <Settings className="w-4 h-4 mr-2" />
            Settings
          </Link>
        </Button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {stats.map(({ icon: Icon, label, count, href }) => {
          const card = (
            <Card className={href ? 'hover:shadow-md transition-shadow cursor-pointer' : ''}>
              <CardHeader className="pb-1">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Icon className="w-4 h-4" /> {label}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">{count}</p>
              </CardContent>
            </Card>
          )
          return href ? (
            <Link key={label} href={href}>{card}</Link>
          ) : (
            <div key={label}>{card}</div>
          )
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Agents list */}
        <div className="lg:col-span-2 space-y-3">
          <h2 className="text-lg font-semibold">Agents</h2>
          {client.agents.length === 0 ? (
            <div className="text-center py-10 border rounded-lg text-muted-foreground">
              <p>No agents yet for this client</p>
              <Button asChild className="mt-3" size="sm">
                <Link href={`/agents/clients/${clientId}/agents/new`}>Create first agent</Link>
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {client.agents.map((agent) => (
                <Link key={agent.id} href={`/agents/clients/${clientId}/agents/${agent.id}`}>
                  <Card className="hover:shadow-md transition-shadow cursor-pointer">
                    <CardHeader className="pb-1">
                      <CardTitle className="text-sm flex items-center gap-2">
                        <span>{agent.avatarEmoji}</span> {agent.name}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-xs text-muted-foreground">{agent.role}</p>
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Activity feed */}
        <div className="space-y-3">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Activity className="w-5 h-5" /> Recent Activity
          </h2>
          <ActivityFeed events={activity} />
        </div>
      </div>

      {/* Memories */}
      <div>
        <h2 className="text-lg font-semibold mb-1 flex items-center gap-2">
          <Brain className="w-5 h-5" /> Memory
        </h2>
        <p className="text-xs text-muted-foreground mb-3">
          Automatically extracted after conversations and injected into every agent&apos;s context.
        </p>
        <MemoryList clientId={clientId} initialMemories={memories} />
      </div>
    </div>
  )
}
