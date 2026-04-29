import { notFound } from 'next/navigation'
import { getClient } from '@/actions/agents/clients'
import { getContentOutputs } from '@/actions/agents/content'
import { ContentLibrary } from '@/components/agents/ContentLibrary'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'

export default async function ContentPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  const [client, outputs] = await Promise.all([
    getClient(clientId),
    getContentOutputs(clientId),
  ])
  if (!client) notFound()

  return (
    <div className="p-8 space-y-6">
      <div>
        <AgentsBreadcrumb
          crumbs={[
            { label: 'Clients', href: '/agents' },
            { label: client.name, href: `/agents/clients/${clientId}` },
            { label: 'Content Library' },
          ]}
        />
        <h1 className="text-2xl font-semibold tracking-tight text-white/95">Content Library</h1>
        <p className="text-sm text-white/40 mt-1">
          {outputs.length} piece{outputs.length !== 1 ? 's' : ''} of content
        </p>
      </div>
      <ContentLibrary outputs={outputs} />
    </div>
  )
}
