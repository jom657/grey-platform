import { FeatureNotEnabled } from '@/components/shared/FeatureNotEnabled'
import { scopeAllowsFeature } from '@/lib/agencies/features'
import { getAgencyScope } from '@/lib/agencies/scope'
import { automationFeature } from '@/lib/agencies/constants'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ChevronLeft, Radar, CalendarClock, CircleDot, Inbox, MessageSquareReply, Users, Building2 } from 'lucide-react'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { formatDistanceToNow } from 'date-fns'
import { getAutomation, getAutomationStats } from '@/actions/automations'
import { AutomationDetailTabs } from '@/components/automations/AutomationDetailTabs'

export const dynamic = 'force-dynamic'

const CRON_LABELS: Record<string, string> = {
  '0 18 * * *': 'Daily · 2 AM PHT',
  '0 * * * *': 'Every hour',
  '0 18 * * 1': 'Weekly · Monday',
  '0 18 1 * *': 'Monthly · 1st, 2 AM PHT',
}
const cronLabel = (expr: string) => CRON_LABELS[expr] ?? expr

export default async function AutomationDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>
  searchParams?: Promise<{ tab?: string }>
}) {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') redirect('/dashboard')

  const { key } = await params
  if (!(await scopeAllowsFeature(await getAgencyScope(), automationFeature(key)))) return <FeatureNotEnabled />
  const automation = await getAutomation(key)
  if (!automation) notFound()

  const stats = await getAutomationStats(automation.id)

  const isMentions = automation.key === 'forum-mentions'
  const tiles = [
    ...(isMentions
      ? [
          { label: 'New mentions', value: stats.newMentions, Icon: Inbox, accent: 'text-primary' },
          { label: 'Engaged', value: stats.engagedMentions, Icon: MessageSquareReply, accent: 'text-emerald-500' },
        ]
      : []),
    { label: 'Enrolled clients', value: stats.enrolledClients, Icon: Users, accent: 'text-sky-500' },
    { label: 'Active clients', value: stats.totalClients, Icon: Building2, accent: 'text-muted-foreground' },
  ]

  return (
    <div className="mx-auto w-full max-w-[1080px] space-y-6 p-4 sm:p-6 lg:p-8">
      <Link
        href="/automations"
        className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronLeft className="h-3.5 w-3.5" /> Automations
      </Link>

      {/* Hero */}
      <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-card p-5 sm:p-6 shadow-xs">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/10 blur-3xl"
        />
        <div className="relative flex flex-wrap items-start gap-4">
          <div className="brand-mark flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/12 ring-1 ring-inset ring-primary/25">
            <Radar className="h-6 w-6 text-primary" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] font-bold tracking-tight">{automation.name}</h1>
            {automation.description && (
              <p className="mt-0.5 text-sm text-muted-foreground">{automation.description}</p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ring-1 ring-inset ${
                  automation.enabled
                    ? 'bg-emerald-500/12 text-emerald-500 ring-emerald-500/25'
                    : 'bg-muted/60 text-muted-foreground ring-border/60'
                }`}
              >
                <CircleDot className="h-3 w-3" />
                {automation.enabled ? 'Active' : 'Paused'}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-muted/60 px-2.5 py-1 font-medium text-muted-foreground ring-1 ring-inset ring-border/60">
                <CalendarClock className="h-3 w-3" />
                {cronLabel(automation.cronExpr)}
              </span>
              {automation.lastRunAt && (
                <span className="text-muted-foreground">
                  Last run {formatDistanceToNow(new Date(automation.lastRunAt), { addSuffix: true })}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Stat tiles */}
        <div className="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {tiles.map((t) => {
            const Icon = t.Icon
            return (
              <div
                key={t.label}
                className="rounded-xl border border-border/50 bg-background/40 p-3.5"
              >
                <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
                  <Icon className={`h-3.5 w-3.5 ${t.accent}`} />
                  {t.label}
                </div>
                <div className="mt-1 text-2xl font-bold tabular-nums tracking-tight">{t.value}</div>
              </div>
            )
          })}
        </div>
      </div>

      <AutomationDetailTabs
        automation={automation}
        stats={stats}
        initialTab={(await searchParams)?.tab === 'settings' ? 'settings' : undefined}
      />
    </div>
  )
}
