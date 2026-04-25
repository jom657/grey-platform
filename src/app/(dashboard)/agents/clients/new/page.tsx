import { ClientForm } from '@/components/agents/ClientForm'

export default function NewClientPage() {
  return (
    <div className="p-6 space-y-4">
      <h1 className="text-2xl font-bold">New Client</h1>
      <ClientForm />
    </div>
  )
}
