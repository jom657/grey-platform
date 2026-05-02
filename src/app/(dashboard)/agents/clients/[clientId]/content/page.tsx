import { notFound } from 'next/navigation'
import { getClient } from '@/actions/agents/clients'
import { getContentOutputs } from '@/actions/agents/content'
import { ContentLibrary } from '@/components/agents/ContentLibrary'
import { ContentLibraryAddForm } from '@/components/agents/ContentLibraryAddForm'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { Library, Sparkles } from 'lucide-react'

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
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AgentsBreadcrumb
        crumbs={[
          { label: 'Clients', href: '/agents' },
          { label: client.name, href: `/agents/clients/${clientId}` },
          { label: 'Content Library' },
        ]}
      />

      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/12 text-amber-500 ring-1 ring-inset ring-amber-500/20 shadow-sm shrink-0">
            <Library className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>{client.name}</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              Content Library
            </h1>
            <p className="text-sm text-muted-foreground">
              {outputs.length} piece{outputs.length !== 1 ? 's' : ''} of polished content saved for this client.
            </p>
          </div>
        </div>
      </div>

      <ContentLibraryAddForm clientId={clientId} />

      <ContentLibrary outputs={outputs} />
    </div>
  )
}
