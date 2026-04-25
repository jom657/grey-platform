import { getClient } from '@/actions/agents/clients'
import { ClientForm } from '@/components/agents/ClientForm'
import { notFound } from 'next/navigation'

export default async function ClientSettingsPage({
  params,
}: {
  params: Promise<{ clientId: string }>
}) {
  const { clientId } = await params
  const client = await getClient(clientId)
  if (!client) notFound()

  return (
    <div className="p-6 space-y-4">
      <h1 className="text-2xl font-bold">Client Settings — {client.name}</h1>
      <ClientForm client={client} />
    </div>
  )
}
