import { getClient } from '@/actions/agents/clients'
import { getClientProjectLink, listAvailableProjects } from '@/actions/agents/agent-projects'
import { ClientForm } from '@/components/agents/ClientForm'
import { ClientProjectManager } from '@/components/agents/ClientProjectManager'
import { ClientCrmLinkageCard } from '@/components/crm/ClientCrmLinkageCard'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
import { Card } from '@/components/ui/card'
import { Link2, Plug, Settings, Sparkles } from 'lucide-react'
import { notFound } from 'next/navigation'

export default async function ClientSettingsPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  const [client, projectLink, availableProjects] = await Promise.all([
    getClient(clientId),
    getClientProjectLink(clientId),
    listAvailableProjects(),
  ])
  if (!client) notFound()

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AgentsBreadcrumb
        crumbs={[
          { label: 'Clients', href: '/agents' },
          { label: client.name, href: `/agents/clients/${clientId}` },
          { label: 'Settings' },
        ]}
      />

      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
            <Settings className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>{client.name}</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              Client Settings
            </h1>
            <p className="text-sm text-muted-foreground">
              Edit brand details, voice, and connected project for this client.
            </p>
          </div>
        </div>
      </div>

      {/* Two-column layout: form + sidebar */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_340px] gap-6 items-start">
        {/* Left: client form */}
        <ClientForm client={client} />

        {/* Right column: linkage cards stacked */}
        <div className="space-y-6">
          {/* Connected Project */}
          <Card className="!py-0 relative overflow-hidden">
            <div className="pointer-events-none absolute -top-14 -right-14 h-32 w-32 rounded-full bg-accent/12 blur-3xl" />
            <div className="relative p-5 space-y-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/12 text-accent ring-1 ring-inset ring-accent/20">
                  <Link2 className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-[14px] font-semibold tracking-tight">Connected Project</h2>
                  <p className="text-[11px] text-muted-foreground mt-0.5">Link this client to a tracker project.</p>
                </div>
              </div>
              <ClientProjectManager
                clientId={clientId}
                initialLink={projectLink}
                availableProjects={availableProjects}
              />
            </div>
          </Card>

          {/* Connected CRM (HighLevel sub-account) */}
          <Card className="!py-0 relative overflow-hidden">
            <div className="pointer-events-none absolute -top-14 -right-14 h-32 w-32 rounded-full bg-primary/12 blur-3xl" />
            <div className="relative p-5 space-y-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
                  <Plug className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-[14px] font-semibold tracking-tight">Connected CRM</h2>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Wire this client to a HighLevel sub-account so agents can read CRM data.
                  </p>
                </div>
              </div>
              <ClientCrmLinkageCard
                clientId={clientId}
                initialLocationId={client.ghlLocationId}
                initialLocationName={client.ghlLocation?.name ?? null}
              />
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
