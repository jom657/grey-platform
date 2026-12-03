'use client'

import { useCallback, useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Facebook, Instagram, Loader2, Unplug } from 'lucide-react'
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
import { disconnectMeta, getMetaConnectionView, pickMetaPage, type MetaConnectionView } from '@/actions/blog-meta'
import { Chip, TONE } from '@/components/tools/content/shared'

// Blog settings → the client's Facebook Page and its Instagram account, used to
// share each post's Short as a Reel and to post the blog to Facebook / Instagram.
// The sheet is open to every team role; the connect route and actions check again.
export function MetaConnectRow({ clientAccountId }: { clientAccountId: string }) {
  const [v, setV] = useState<MetaConnectionView | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, start] = useTransition()

  const load = useCallback(() => getMetaConnectionView(clientAccountId).then(setV).catch(() => setV(null)), [clientAccountId])
  useEffect(() => {
    void load()
  }, [load])

  const connectHref = `/api/integrations/meta/connect?clientAccountId=${encodeURIComponent(clientAccountId)}`
  const disconnect = () =>
    start(async () => {
      const r = await disconnectMeta(clientAccountId)
      setConfirming(false)
      if (!r.ok) return void toast.error(r.error)
      toast.success('Facebook disconnected')
      await load()
    })
  const pick = (pageId: string) =>
    start(async () => {
      const r = await pickMetaPage(clientAccountId, pageId)
      if (!r.ok) return void toast.error(r.error)
      toast.success('Facebook connected')
      await load()
    })

  if (!v) return <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />

  const connectButton = (label: string) =>
    v.configured ? (
      <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
        <a href={connectHref}>
          <Facebook className="h-3.5 w-3.5" />
          {label}
        </a>
      </Button>
    ) : (
      <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled>
        <Facebook className="h-3.5 w-3.5" />
        {label}
      </Button>
    )

  const avatar = (src: string | null) =>
    src ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" className="h-7 w-7 shrink-0 rounded-full ring-1 ring-border/60" />
    ) : (
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-sky-500/12 ring-1 ring-inset ring-sky-500/20">
        <Facebook className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
      </span>
    )

  return (
    <div className="space-y-2 rounded-lg border border-border/60 p-3">
      {v.state === 'none' && (
        <div className="flex flex-wrap items-center gap-2.5">
          <p className="min-w-0 flex-1 text-[12.5px] text-muted-foreground">
            {v.configured
              ? "Connect the client's Facebook Page to share each post's Short as a Reel on Facebook and Instagram."
              : "Facebook isn't set up yet (PLATFORM_META_APP_ID / PLATFORM_META_APP_SECRET)."}
          </p>
          {connectButton('Connect Facebook')}
        </div>
      )}

      {v.state === 'pick' && (
        <div className="space-y-2">
          <p className="text-[12.5px] text-muted-foreground">This Facebook account manages several Pages. Pick the client&apos;s Page.</p>
          <ul className="divide-y divide-border/60 rounded-md border border-border/60">
            {v.pages.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2.5 px-2.5 py-2">
                {avatar(p.picture)}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{p.name}</p>
                  <p className="truncate text-[11.5px] text-muted-foreground">
                    {p.igUsername ? `Instagram @${p.igUsername}` : 'No Instagram account linked'}
                  </p>
                </div>
                <Button size="sm" variant="outline" className="h-7 text-[12px]" disabled={busy} onClick={() => pick(p.id)}>
                  Use this Page
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {v.state === 'connected' && (
        <>
          <div className="flex flex-wrap items-center gap-2.5">
            {avatar(v.pagePicture)}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium">{v.pageName}</p>
              {v.igUsername && (
                <p className="flex items-center gap-1 truncate text-[11.5px] text-muted-foreground">
                  <Instagram className="h-3 w-3 shrink-0" />@{v.igUsername}
                </p>
              )}
            </div>
            {v.broken ? <Chip className={TONE.AMBER}>Reconnect Facebook</Chip> : <Chip className={TONE.EMERALD}>Connected</Chip>}
            {!v.igUsername && <Chip className={TONE.AMBER}>No Instagram account linked</Chip>}
            {v.broken && connectButton('Reconnect')}
            <Button size="sm" variant="ghost" className="h-8 gap-1.5 text-muted-foreground" disabled={busy} onClick={() => setConfirming(true)}>
              <Unplug className="h-3.5 w-3.5" />
              Disconnect
            </Button>
          </div>
          {!v.igUsername && (
            <p className="text-[12px] text-amber-700 dark:text-amber-300">
              Link an Instagram professional account to this Page in Meta Business Suite, then Reconnect.
            </p>
          )}
        </>
      )}

      {v.state !== 'none' && (
        <p className="text-[12px] text-muted-foreground">
          Sign in with a Facebook account that has a role on the client&apos;s Page. Reels are shared only when someone clicks Share.
        </p>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Facebook?</AlertDialogTitle>
            <AlertDialogDescription>
              The app stops posting to {v.state === 'connected' ? v.pageName : 'this Page'}. Posts already on Facebook and Instagram stay there.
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
