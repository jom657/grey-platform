import { getClients } from '@/actions/agents/clients'
import { ClientsTable } from '@/components/agents/ClientsTable'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { Plus, Users } from 'lucide-react'

export const dynamic = 'force-dynamic'

export default async function AgentsPage() {
  const clients = await getClients()

  return (
    <div className="min-h-screen p-8" style={{ background: '#09090b' }}>
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-4">
          <div
            className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"
            style={{ background: 'rgba(124,58,237,0.15)', border: '1px solid rgba(124,58,237,0.25)' }}
          >
            <Users className="w-5 h-5 text-violet-400" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-white/95 tracking-tight">Clients</h1>
            <p className="text-xs text-white/35 mt-0.5">
              {clients.length} client{clients.length !== 1 ? 's' : ''} · AI agents workspace
            </p>
          </div>
        </div>
        <Button
          asChild
          className="h-8 text-xs bg-violet-600 hover:bg-violet-500 text-white border-0 gap-1.5"
        >
          <Link href="/agents/clients/new">
            <Plus className="w-3.5 h-3.5" />
            New Client
          </Link>
        </Button>
      </div>

      <ClientsTable clients={clients} />
    </div>
  )
}
