'use client'

// The platform team's view of an agency's agent runs this month, on /portal/agents. An ADMIN or
// MANAGER can change the agency's monthly cap (setAgencyAgentRunCap checks the role again) or put
// it back to the default. No cap (the house agency) has nothing to edit.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Gauge, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { setAgencyAgentRunCap } from '@/actions/agency-agents-admin'

const FAILED = 'Something went wrong. Please try again.'

export function AgentUsageCard({
  agencyId,
  runs,
  cap,
  canEdit,
}: {
  agencyId: string
  runs: number
  cap: number | null
  canEdit: boolean
}) {
  const router = useRouter()
  const [draft, setDraft] = useState(cap === null ? '' : String(cap))
  const [pending, start] = useTransition()
  const editable = canEdit && cap !== null

  function save(next: number | null) {
    start(async () => {
      try {
        const res = await setAgencyAgentRunCap(agencyId, next)
        if ('error' in res) {
          toast.error(res.error)
          return
        }
        toast.success(next === null ? 'The cap is back to the default.' : 'Cap saved.')
        router.refresh()
      } catch {
        toast.error(FAILED)
      }
    })
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const n = Number(draft.trim())
    if (!draft.trim() || !Number.isInteger(n) || n < 0 || n > 100000) {
      toast.error('The cap must be a whole number from 0 to 100000')
      return
    }
    save(n)
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
            <Gauge className="h-4 w-4" aria-hidden />
          </div>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold tracking-tight text-foreground">Usage</h2>
            <p className="text-sm tabular-nums text-muted-foreground">
              Runs this month: <span className="font-medium text-foreground">{runs}</span> / {cap === null ? 'No cap' : cap}
            </p>
          </div>
        </div>
        {editable && (
          <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
            <label htmlFor="agent-run-cap" className="text-sm text-muted-foreground">
              Monthly cap
            </label>
            <Input
              id="agent-run-cap"
              type="number"
              inputMode="numeric"
              min={0}
              max={100000}
              step={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="h-9 w-28 tabular-nums"
              disabled={pending}
            />
            <Button type="submit" size="sm" disabled={pending}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Save
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => save(null)}>
              Use default
            </Button>
          </form>
        )}
      </div>
    </section>
  )
}
