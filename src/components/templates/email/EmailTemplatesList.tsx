'use client'

import Link from 'next/link'
import { Plus, Mail, Trash2, Sparkles } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { toggleEmailTemplate, deleteEmailTemplate } from '@/actions/email-templates'
import { useTransition } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

interface EmailTemplateRow {
  id: string
  name: string
  description: string | null
  enabled: boolean
  updatedAt: Date
  _count: { sends: number }
}

const VARIABLE_REFERENCE: Array<{ token: string; meaning: string }> = [
  { token: '{{task_title}}', meaning: 'Title of the task being shared' },
  { token: '{{task_description}}', meaning: 'Body of the task description' },
  { token: '{{task_url}}', meaning: 'Deep link back to the task in MagnetOS' },
  { token: '{{client_name}}', meaning: 'Client business name' },
  { token: '{{client_first_name}}', meaning: 'Best-effort first name' },
  { token: '{{agency_name}}', meaning: 'Your agency name (env: AGENCY_NAME)' },
]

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

  const totalSends = templates.reduce((sum, t) => sum + t._count.sends, 0)
  const enabledCount = templates.filter((t) => t.enabled).length

  return (
    <div className="space-y-6">
      {/* Eyebrow strip — context line + primary CTA */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          <Sparkles className="h-3 w-3 text-primary" />
          <span>Global library</span>
          <span className="text-foreground/20">·</span>
          <span className="tabular-nums">
            {templates.length} {templates.length === 1 ? 'template' : 'templates'}
          </span>
          {templates.length > 0 && (
            <>
              <span className="text-foreground/20">·</span>
              <span className="tabular-nums">{enabledCount} active</span>
              <span className="text-foreground/20">·</span>
              <span className="tabular-nums">
                {totalSends} {totalSends === 1 ? 'send' : 'sends'}
              </span>
            </>
          )}
        </div>
        <Button asChild size="sm">
          <Link href="/templates/email/new" className="gap-1.5">
            <Plus className="h-4 w-4" />
            New email template
          </Link>
        </Button>
      </div>

      {/* List or empty state */}
      {templates.length === 0 ? (
        <Card className="!py-0 overflow-hidden">
          <div className="relative px-6 py-16 text-center">
            {/* Soft radial wash — matches the analytics empty-state treatment */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 opacity-60"
              style={{
                backgroundImage:
                  'radial-gradient(circle at 50% 0%, oklch(from var(--primary) l c h / 0.10), transparent 60%)',
              }}
            />
            <div className="relative">
              <div className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-inset ring-primary/25">
                <Mail className="h-5 w-5 text-primary" />
              </div>
              <p className="font-semibold text-base">No email templates yet</p>
              <p className="text-sm text-muted-foreground mt-1 mb-5 max-w-sm mx-auto">
                Create your first template so members can ping the client in one click when a task is done.
              </p>
              <Button asChild>
                <Link href="/templates/email/new" className="gap-1.5">
                  <Plus className="h-4 w-4" />
                  Create your first template
                </Link>
              </Button>
            </div>
          </div>
        </Card>
      ) : (
        <Card className="!py-0 overflow-hidden">
          <ul className="divide-y divide-border/40">
            {templates.map((t) => {
              const used = t._count.sends
              return (
                <li
                  key={t.id}
                  className={cn(
                    'group relative flex items-center gap-4 px-4 py-3.5 transition-colors',
                    'hover:bg-muted/40',
                    !t.enabled && 'opacity-60',
                  )}
                >
                  {/* Icon chip */}
                  <div
                    className={cn(
                      'shrink-0 inline-flex h-10 w-10 items-center justify-center rounded-xl ring-1 ring-inset transition-colors',
                      t.enabled
                        ? 'bg-sky-500/12 ring-sky-500/25 text-sky-500'
                        : 'bg-muted ring-border/60 text-muted-foreground',
                    )}
                  >
                    <Mail className="h-4 w-4" />
                  </div>

                  {/* Name + description + meta */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-[14px] truncate text-foreground">{t.name}</p>
                      {!t.enabled && (
                        <span className="shrink-0 text-[10px] leading-none px-1.5 py-1 rounded-full font-semibold uppercase tracking-wider bg-muted text-muted-foreground ring-1 ring-inset ring-border/60">
                          Disabled
                        </span>
                      )}
                    </div>
                    {t.description && (
                      <p className="text-[12.5px] text-muted-foreground truncate mt-0.5">
                        {t.description}
                      </p>
                    )}
                    <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 text-[10.5px] font-medium px-1.5 py-0.5 rounded-full ring-1 ring-inset tabular-nums',
                          used > 0
                            ? 'bg-emerald-500/10 text-emerald-500 ring-emerald-500/20'
                            : 'bg-muted/60 text-muted-foreground ring-border/50',
                        )}
                      >
                        Used {used}×
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-medium px-1.5 py-0.5 rounded-full bg-muted/40 text-muted-foreground ring-1 ring-inset ring-border/40">
                        Updated {formatDistanceToNow(t.updatedAt, { addSuffix: true })}
                      </span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={pending}
                      onClick={() => handleToggle(t.id, !t.enabled)}
                      className="h-8 text-[12px] text-muted-foreground hover:text-foreground"
                    >
                      {t.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="h-8 text-[12px]"
                    >
                      <Link href={`/templates/email/${t.id}/edit`}>Edit</Link>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={pending}
                      onClick={() => handleDelete(t.id, t.name)}
                      title={`Delete "${t.name}"`}
                      aria-label={`Delete ${t.name}`}
                      className="h-8 w-8 text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      {/* Available variables reference card — fills dead canvas, useful at all list sizes */}
      <Card className="!py-0 overflow-hidden">
        <div className="px-5 pt-4 pb-3 border-b border-border/40">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Available variables
            </p>
            <div className="flex-1 h-px bg-border/40" />
            <p className="text-[11px] text-muted-foreground">
              Substituted server-side at send time
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-border/30">
          <ul className="divide-y divide-border/30">
            {VARIABLE_REFERENCE.slice(0, 3).map((v) => (
              <li key={v.token} className="px-5 py-3 flex items-baseline gap-3">
                <code className="font-mono text-[12px] text-sky-500 shrink-0 whitespace-nowrap">
                  {v.token}
                </code>
                <span className="text-[12px] text-muted-foreground">{v.meaning}</span>
              </li>
            ))}
          </ul>
          <ul className="divide-y divide-border/30">
            {VARIABLE_REFERENCE.slice(3).map((v) => (
              <li key={v.token} className="px-5 py-3 flex items-baseline gap-3">
                <code className="font-mono text-[12px] text-sky-500 shrink-0 whitespace-nowrap">
                  {v.token}
                </code>
                <span className="text-[12px] text-muted-foreground">{v.meaning}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="px-5 py-2.5 border-t border-border/40 bg-muted/20">
          <p className="text-[11px] text-muted-foreground">
            Unknown tokens are left as-is in the sent email so authoring mistakes stay visible.
          </p>
        </div>
      </Card>
    </div>
  )
}
