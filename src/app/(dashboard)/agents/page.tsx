import { getClients } from '@/actions/agents/clients'
import { ClientsTable } from '@/components/agents/ClientsTable'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { Plus, Users, Sparkles } from 'lucide-react'

export const dynamic = 'force-dynamic'

export default async function AgentsPage() {
  const clients = await getClients()

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 shadow-sm shrink-0">
            <Users className="h-[19px] w-[19px]" strokeWidth={2} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
              <Sparkles className="h-3 w-3 text-primary" />
              <span>AI Agents · Workspace</span>
            </p>
            <h1 className="text-[24px] sm:text-[28px] lg:text-[30px] font-bold tracking-tight leading-tight">
              Clients
            </h1>
            <p className="text-sm text-muted-foreground">
              {clients.length} client{clients.length !== 1 ? 's' : ''} configured. Each client has its own agents, knowledge, and memory.
            </p>
          </div>
        </div>
        <Button asChild size="sm" className="gap-1.5 rounded-lg">
          <Link href="/agents/clients/new">
            <Plus className="h-4 w-4" />
            New Client
          </Link>
        </Button>
      </div>

      <ClientsTable clients={clients} />
    </div>
  )
}
