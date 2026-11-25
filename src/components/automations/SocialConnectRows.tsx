'use client'

import { useCallback, useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { BookOpen, Globe, Linkedin, Loader2, Pin, Twitter, Unplug, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  disconnectSocial,
  getSocialConnectionViews,
  pickSocialConnectionTarget,
  type SocialConnectionView,
} from '@/actions/social-connections'
import { Chip, TONE } from '@/components/tools/content/shared'

const ICONS: Record<string, LucideIcon> = {
  linkedin: Linkedin,
  pinterest: Pin,
  x: Twitter,
  wordpresscom: Globe,
  blogger: BookOpen,
  tumblr: BookOpen,
}

const ENV_HINT: Record<string, string> = {
  linkedin: 'LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET',
  pinterest: 'PINTEREST_CLIENT_ID / PINTEREST_CLIENT_SECRET',
  x: 'X_CLIENT_ID / X_CLIENT_SECRET',
  wordpresscom: 'WPCOM_CLIENT_ID / WPCOM_CLIENT_SECRET',
  blogger: 'GOOGLE_BLOGGER_CLIENT_ID / GOOGLE_BLOGGER_CLIENT_SECRET',
  tumblr: 'TUMBLR_CLIENT_ID / TUMBLR_CLIENT_SECRET',
}

// Blog settings → LinkedIn, Pinterest, X, WordPress.com, Blogger, Tumblr: one
// row each. Posts go out only for ticked channels, on Approve / Post now or the
// client's auto-publish. The sheet is open to every team role; actions check again.
export function SocialConnectRows({ clientAccountId }: { clientAccountId: string }) {
  const [views, setViews] = useState<SocialConnectionView[] | null>(null)
  const load = useCallback(
    () => getSocialConnectionViews(clientAccountId).then(setViews).catch(() => setViews([])),
    [clientAccountId]
  )
  useEffect(() => {
    void load()
  }, [load])

  if (!views) return <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
  if (views[0]?.state === 'white_label')
    return (
      <p className="rounded-lg border border-border/60 p-3 text-[12.5px] text-muted-foreground">
        This client belongs to a white-label agency. These connections use Magnet&apos;s own apps, so they aren&apos;t available.
        Post from the agency&apos;s accounts with the Copy buttons.
      </p>
    )
  return (
    <div className="divide-y divide-border/60 rounded-lg border border-border/60">
      {views.map((v) => (
        <SocialRow key={v.provider} v={v} clientAccountId={clientAccountId} reload={load} />
      ))}
    </div>
  )
}

function SocialRow({ v, clientAccountId, reload }: { v: SocialConnectionView; clientAccountId: string; reload: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, start] = useTransition()
  const Icon = ICONS[v.provider] ?? Globe
  const href = `/api/integrations/${v.provider}/connect?clientAccountId=${encodeURIComponent(clientAccountId)}`

  const pick = (targetId: string) =>
    start(async () => {
      const r = await pickSocialConnectionTarget(clientAccountId, v.provider, targetId)
      if (!r.ok) return void toast.error(r.error)
      toast.success(`${v.label} connected`)
      await reload()
    })
  const disconnect = () =>
    start(async () => {
      const r = await disconnectSocial(clientAccountId, v.provider)
      setConfirming(false)
      if (!r.ok) return void toast.error(r.error)
      toast.success(`${v.label} disconnected`)
      await reload()
    })

  const connect = (label: string) =>
    v.configured ? (
      <Button asChild size="sm" variant="outline" className="h-7 text-[12px]">
        <a href={href}>{label}</a>
      </Button>
    ) : (
      <Button size="sm" variant="outline" className="h-7 text-[12px]" disabled title={`Needs ${ENV_HINT[v.provider]} on the server`}>
        {label}
      </Button>
    )

  return (
    <div className="space-y-2 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-muted ring-1 ring-inset ring-border/60">
          <Icon className="h-3.5 w-3.5 text-foreground/70" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium">{v.label}</p>
          <p className="truncate text-[11.5px] text-muted-foreground">
            {v.state === 'connected'
              ? v.targetName
              : v.state === 'pick'
                ? `Signed in as ${v.accountName ?? 'unknown'}. Pick a ${v.targetNoun}.`
                : v.configured
                  ? 'Not connected'
                  : `Not set up yet (${ENV_HINT[v.provider]})`}
          </p>
        </div>
        {v.state === 'connected' &&
          (v.broken ? <Chip className={TONE.AMBER}>Reconnect {v.label}</Chip> : <Chip className={TONE.EMERALD}>Connected</Chip>)}
        {v.state === 'none' && connect('Connect')}
        {v.state === 'connected' && v.broken && connect('Reconnect')}
        {(v.state === 'connected' || v.state === 'pick') && (
          <Button size="sm" variant="ghost" className="h-7 gap-1 text-[12px] text-muted-foreground" disabled={busy} onClick={() => setConfirming(true)}>
            <Unplug className="h-3.5 w-3.5" />
            Disconnect
          </Button>
        )}
      </div>

      {v.state === 'pick' && (
        <ul className="divide-y divide-border/60 rounded-md border border-border/60">
          {v.targets.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-2.5 px-2.5 py-1.5">
              <p className="min-w-0 flex-1 truncate text-[12.5px]">{t.name}</p>
              <Button size="sm" variant="outline" className="h-7 text-[12px]" disabled={busy} onClick={() => pick(t.id)}>
                Use this {v.targetNoun}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {v.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              MagnetOS stops posting to {v.state === 'connected' ? v.targetName : v.label}. Posts already there stay there.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={disconnect}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
