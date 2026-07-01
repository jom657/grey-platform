'use client'

import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'

const TABS = [
  { id: 'project', label: 'Project templates' },
  { id: 'email', label: 'Email templates' },
  { id: 'service-setup', label: 'Service setup' },
] as const
type TabId = (typeof TABS)[number]['id']

export function TemplatesTabs({ active }: { active: TabId }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()

  function setTab(next: TabId) {
    const sp = new URLSearchParams(params.toString())
    if (next === 'project') sp.delete('tab')
    else sp.set('tab', next)
    const qs = sp.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname)
  }

  return (
    <div className="flex items-center gap-1 border-b border-border/60">
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => setTab(t.id)}
          className={cn(
            'px-3 py-2 text-[13px] font-medium border-b-2 -mb-px transition-colors',
            t.id === active
              ? 'border-primary text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

export type { TabId }
