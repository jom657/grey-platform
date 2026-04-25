import { getClients } from '@/actions/agents/clients'
import { ClientCard } from '@/components/agents/ClientCard'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { Plus } from 'lucide-react'

export default async function AgentsPage() {
  const clients = await getClients()

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Agents</h1>
          <p className="text-muted-foreground">Manage AI agents for your clients</p>
        </div>
        <Button asChild>
          <Link href="/agents/clients/new">
            <Plus className="w-4 h-4 mr-2" />
            New Client
          </Link>
        </Button>
      </div>

      {clients.length === 0 ? (
        <div className="text-center py-20 text-muted-foreground">
          <p className="text-lg">No clients yet</p>
          <p className="text-sm">Create your first client to get started</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {clients.map((client) => (
            <ClientCard key={client.id} client={client} />
          ))}
        </div>
      )}
    </div>
  )
}
