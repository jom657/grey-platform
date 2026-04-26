import { getClient } from '@/actions/agents/clients'
import { getMemories } from '@/actions/agents/memories'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Settings, Bot, BookOpen, MessageSquare, Brain } from 'lucide-react'
import { MemoryList } from '@/components/agents/MemoryList'

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  const [client, memories] = await Promise.all([
    getClient(clientId),
    getMemories(clientId),
  ])
  if (!client) notFound()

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
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { icon: Bot, label: 'Agents', count: client.agents.length, href: `/agents/clients/${clientId}/agents/new` },
          { icon: BookOpen, label: 'KB Docs', count: client._count.documents, href: `/agents/clients/${clientId}/knowledge` },
          { icon: MessageSquare, label: 'Conversations', count: client._count.conversations, href: `/agents/clients/${clientId}/conversations` },
          { icon: Brain, label: 'Memories', count: memories.filter((m) => m.active).length, href: null },
        ].map(({ icon: Icon, label, count, href }) => {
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

      {/* Agents list */}
      <div>
        <h2 className="text-lg font-semibold mb-3">Agents</h2>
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
