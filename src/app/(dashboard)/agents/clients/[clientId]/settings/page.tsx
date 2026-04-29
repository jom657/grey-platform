import { getClient } from '@/actions/agents/clients'
import { getClientProjectLink, listAvailableProjects } from '@/actions/agents/agent-projects'
import { ClientForm } from '@/components/agents/ClientForm'
import { ClientProjectManager } from '@/components/agents/ClientProjectManager'
import { AgentsBreadcrumb } from '@/components/agents/AgentsBreadcrumb'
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
    <div className="p-8 space-y-8">
      {/* Header */}
      <div>
        <AgentsBreadcrumb
          crumbs={[
            { label: 'Clients', href: '/agents' },
            { label: client.name, href: `/agents/clients/${clientId}` },
            { label: 'Settings' },
          ]}
        />
        <h1 className="text-2xl font-semibold tracking-tight text-white/95">Client Settings</h1>
        <p className="text-sm text-white/35 mt-0.5">{client.name}</p>
      </div>

      {/* Two-column layout: form + sidebar */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-8 items-start">
        {/* Left: client form */}
        <ClientForm client={client} />

        {/* Right: Connected Project */}
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-5 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-white/70 uppercase tracking-wider">Connected Project</h2>
          </div>
          <ClientProjectManager
            clientId={clientId}
            initialLink={projectLink}
            availableProjects={availableProjects}
          />
        </div>
      </div>
    </div>
  )
}
