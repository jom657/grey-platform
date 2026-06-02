'use client'

import Link from 'next/link'
import { Plus, Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { toggleEmailTemplate, deleteEmailTemplate } from '@/actions/email-templates'
import { useTransition } from 'react'
import { toast } from 'sonner'

interface EmailTemplateRow {
  id: string
  name: string
  description: string | null
  enabled: boolean
  updatedAt: Date
  _count: { sends: number }
}

export function EmailTemplatesList({ templates }: { templates: EmailTemplateRow[] }) {
  const [pending, startTransition] = useTransition()

  function handleToggle(id: string, next: boolean) {
    startTransition(async () => {
      try {
        await toggleEmailTemplate(id, next)
        toast.success(next ? 'Template enabled' : 'Template disabled')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Toggle failed')
      }
    })
  }

  function handleDelete(id: string, name: string) {
    if (!confirm(`Delete "${name}"? Sent emails referencing it stay in the audit log.`)) return
    startTransition(async () => {
      try {
        await deleteEmailTemplate(id)
        toast.success('Template deleted')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Delete failed')
      }
    })
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Reusable email templates members can send from any task card.
        </p>
        <Button asChild size="sm">
          <Link href="/templates/email/new" className="gap-1.5">
            <Plus className="h-4 w-4" />
            New email template
          </Link>
        </Button>
      </div>

      {templates.length === 0 ? (
        <Card className="p-12 text-center">
          <Mail className="h-8 w-8 mx-auto mb-3 text-muted-foreground" />
          <p className="font-medium">No email templates yet</p>
          <p className="text-sm text-muted-foreground mt-1 mb-4">
            Create your first template so members can ping the client when a task is done.
          </p>
          <Button asChild>
            <Link href="/templates/email/new">Create template</Link>
          </Button>
        </Card>
      ) : (
        <Card className="!py-0 overflow-hidden">
          <ul className="divide-y divide-border/50">
            {templates.map((t) => (
              <li key={t.id} className="px-4 py-3 flex items-center gap-3">
                <Mail className="h-4 w-4 text-muted-foreground shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="font-medium text-sm truncate">{t.name}</p>
                    {!t.enabled && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold bg-muted text-muted-foreground">
                        Disabled
                      </span>
                    )}
                  </div>
                  {t.description && (
                    <p className="text-[12px] text-muted-foreground truncate">{t.description}</p>
                  )}
                  <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                    Used {t._count.sends} time{t._count.sends === 1 ? '' : 's'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => handleToggle(t.id, !t.enabled)}
                  >
                    {t.enabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button asChild variant="ghost" size="sm">
                    <Link href={`/templates/email/${t.id}/edit`}>Edit</Link>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => handleDelete(t.id, t.name)}
                    className="text-rose-500 hover:text-rose-500 hover:bg-rose-500/10"
                  >
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
