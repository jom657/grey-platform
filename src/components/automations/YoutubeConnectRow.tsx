'use client'

import { useCallback, useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Loader2, Unplug, Youtube } from 'lucide-react'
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
import { disconnectYoutube, getYoutubeConnection, type YoutubeConnectionView } from '@/actions/blog-youtube'
import { Chip, TONE } from '@/components/tools/content/shared'

// Blog settings → the client's connected YouTube channel, where the blog Short is
// uploaded from the post's Video card. The sheet is open to every team role; the
// connect route and disconnect action check the role again.
export function YoutubeConnectRow({ clientAccountId }: { clientAccountId: string }) {
  const [v, setV] = useState<YoutubeConnectionView | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, start] = useTransition()

  const load = useCallback(() => getYoutubeConnection(clientAccountId).then(setV).catch(() => setV(null)), [clientAccountId])
  useEffect(() => {
    void load()
  }, [load])

  const connectHref = `/api/integrations/youtube/connect?clientAccountId=${encodeURIComponent(clientAccountId)}`
  const disconnect = () =>
    start(async () => {
      const r = await disconnectYoutube(clientAccountId)
      setConfirming(false)
      if (!r.ok) return void toast.error(r.error)
      toast.success('YouTube disconnected')
      await load()
    })

  if (!v) return <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />

  const connectButton = (label: string) =>
    v.configured ? (
      <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
        <a href={connectHref}>
          <Youtube className="h-3.5 w-3.5" />
          {label}
        </a>
      </Button>
    ) : (
      <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled>
        <Youtube className="h-3.5 w-3.5" />
        {label}
      </Button>
    )

  return (
    <div className="space-y-2 rounded-lg border border-border/60 p-3">
      <div className="flex flex-wrap items-center gap-2.5">
        {v.connected ? (
          <>
            {v.channelThumb ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={v.channelThumb} alt="" className="h-7 w-7 rounded-full ring-1 ring-border/60" />
            ) : (
              <span className="grid h-7 w-7 place-items-center rounded-full bg-rose-500/12 ring-1 ring-inset ring-rose-500/20">
                <Youtube className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
              </span>
            )}
            <p className="min-w-0 flex-1 truncate text-[13px] font-medium">{v.channelTitle}</p>
            {v.broken ? <Chip className={TONE.AMBER}>Reconnect YouTube</Chip> : <Chip className={TONE.EMERALD}>Connected</Chip>}
            {v.broken && connectButton('Reconnect')}
            <Button size="sm" variant="ghost" className="h-8 gap-1.5 text-muted-foreground" disabled={busy} onClick={() => setConfirming(true)}>
              <Unplug className="h-3.5 w-3.5" />
              Disconnect
            </Button>
          </>
        ) : (
          <>
            <p className="min-w-0 flex-1 text-[12.5px] text-muted-foreground">
              {v.configured
                ? "Connect the client's channel to upload each post's Short from its Video card."
                : "YouTube isn't set up yet (PLATFORM_YOUTUBE_CLIENT_ID / PLATFORM_YOUTUBE_CLIENT_SECRET)."}
            </p>
            {connectButton('Connect YouTube')}
          </>
        )}
      </div>
      {v.connected && v.matchesSetting === false && (
        <p className="text-[12px] text-amber-700 dark:text-amber-300">
          This is a different channel from the one above. Embeds use the channel above.
        </p>
      )}
      {v.connected && (
        <p className="text-[12px] text-muted-foreground">
          Sign in with the Google account that manages the channel. Shorts are uploaded only when someone clicks Upload.
        </p>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect YouTube?</AlertDialogTitle>
            <AlertDialogDescription>
              The app stops uploading to {v.connected ? v.channelTitle : 'this channel'}. Videos already on YouTube stay there.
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
