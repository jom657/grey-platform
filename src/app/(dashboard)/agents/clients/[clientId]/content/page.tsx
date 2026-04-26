import { notFound } from 'next/navigation'
import { getClient } from '@/actions/agents/clients'
import { getContentOutputs } from '@/actions/agents/content'
import { ContentLibrary } from '@/components/agents/ContentLibrary'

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
    <div className="p-6 space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold">Content Library</h1>
        <p className="text-muted-foreground text-sm mt-1">
          {client.name} · {outputs.length} piece{outputs.length !== 1 ? 's' : ''} of content
        </p>
      </div>
      <ContentLibrary outputs={outputs} />
    </div>
  )
}
