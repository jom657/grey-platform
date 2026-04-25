'use client'

import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Trash2 } from 'lucide-react'
import { deleteApiKey } from '@/actions/agents/api-keys'

export function DeleteApiKeyButton({ id }: { id: string }) {
  const router = useRouter()

  const handleDelete = async () => {
    if (!confirm('Delete this API key? This cannot be undone.')) return
    const result = await deleteApiKey(id)
    if ('error' in result) {
      toast.error(result.error as string)
      return
    }
    toast.success('Key deleted')
    router.refresh()
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={handleDelete}
      className="text-destructive hover:text-destructive"
    >
      <Trash2 className="w-4 h-4" />
    </Button>
  )
}
