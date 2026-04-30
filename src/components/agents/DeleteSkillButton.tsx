'use client'

import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Trash2 } from 'lucide-react'
import { deleteSkill } from '@/actions/agents/skills'

export function DeleteSkillButton({ id }: { id: string }) {
  const router = useRouter()

  const handleDelete = async () => {
    if (!confirm('Delete this skill? Agents using it will lose access.')) return
    const result = await deleteSkill(id)
    if ('error' in result) {
      toast.error(result.error as string)
      return
    }
    toast.success('Skill deleted')
    router.refresh()
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      className="h-7 w-7 text-destructive hover:text-destructive"
      onClick={handleDelete}
    >
      <Trash2 className="w-3.5 h-3.5" />
    </Button>
  )
}
