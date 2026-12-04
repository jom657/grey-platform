'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import type { BlogCadence, SocialChannel } from '@prisma/client'
import { Loader2, Plus, Trash2, PlugZap, ChevronUp, ChevronDown, CalendarClock, PlaySquare } from 'lucide-react'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  getBlogSettings,
  updateBlogSettings,
  testBlogWordPress,
  addBlogTopic,
  moveBlogTopic,
  deleteBlogTopic,
  testBlogYoutube,
} from '@/actions/blog'
import { ALL_CHANNELS, CHANNEL_LABELS, CONNECTED_CHANNELS, SOCIAL_ENABLED } from '@/lib/blog/constants'
import type { BlogDesign } from '@/lib/blog/template/brand'
import { BlogDesignSection } from './BlogDesignSection'
import { YoutubeConnectRow } from './YoutubeConnectRow'
import { MetaConnectRow } from './MetaConnectRow'
import { SocialConnectRows } from './SocialConnectRows'
import { BlogDriveSwitch, driveToStore } from './BlogDriveSwitch'

type Settings = Awaited<ReturnType<typeof getBlogSettings>>

const CADENCES: { value: BlogCadence; label: string }[] = [
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'BIWEEKLY', label: 'Every 2 weeks' },
  { value: 'WEEKLY', label: 'Weekly' },
  { value: 'TWICE_WEEKLY', label: 'Twice weekly (Mon + Thu)' },
]
const NO_CATEGORY = 'none'

const fmtDue = (d: Date | null) =>
  !d || new Date(d).getTime() <= Date.now()
    ? 'now (next weekly run)'
    : new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

// Per-client settings for the Blog & Social automation. Opened from the gear
// icon on a row of Automations → Blog & Social → Clients.
export function BlogSettingsSheet({
  clientAccountId,
  clientName,
  scheduled,
  focus,
  open,
  onOpenChange,
}: {
  clientAccountId: string
  clientName: string
  /** Passed from Tools → Content; undefined on the Automations page (enrollment is visible there). */
  scheduled?: boolean
  /** Opens scrolled to this section ("Set up publishing" lands on WordPress). */
  focus?: 'wordpress'
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const [s, setS] = useState<Settings | null>(null)
  const [wp, setWp] = useState({ url: '', user: '', password: '' })
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([])
  const [topic, setTopic] = useState({ topic: '', keyword: '', notes: '' })
  const [areasText, setAreasText] = useState('')
  const [saving, startSaving] = useTransition()
  const [testing, startTesting] = useTransition()
  const [busy, startBusy] = useTransition()
  const [checkingYt, startCheckingYt] = useTransition()
  const [designDraft, setDesignDraft] = useState<BlogDesign | null>(null)
  const onDesignChange = useCallback((d: BlogDesign | null) => setDesignDraft(d), [])

  const apply = useCallback((r: Settings) => {
    setS(r)
    setWp({ url: r.wpSiteUrl ?? '', user: r.wpUsername ?? '', password: '' })
    setAreasText(r.localAreas.join('\n'))
  }, [])
  const load = useCallback(async () => apply(await getBlogSettings(clientAccountId)), [apply, clientAccountId])

  useEffect(() => {
    if (!open) return
    getBlogSettings(clientAccountId).then(apply)
  }, [open, clientAccountId, apply])

  const wordpressRef = useRef<HTMLElement>(null)
  const loaded = s !== null
  useEffect(() => {
    if (focus === 'wordpress' && loaded) wordpressRef.current?.scrollIntoView({ block: 'start' })
  }, [focus, loaded])

  const toggleChannel = (ch: SocialChannel, on: boolean) =>
    s && setS({ ...s, channels: on ? [...s.channels, ch] : s.channels.filter((c) => c !== ch) })

  // Live: unlocks the Drive switch as the WordPress logins are typed.
  const wpNow = !!(s && wp.url && wp.user && (wp.password || s.hasWpPassword));

  function save() {
    if (!s) return
    startSaving(async () => {
      const res = await updateBlogSettings(clientAccountId, {
        cadence: s.cadence,
        autoPublish: s.autoPublish,
        deliverToDrive: driveToStore(wpNow, s.deliverToDrive),
        approveTopicsFirst: s.approveTopicsFirst,
        channels: s.channels,
        wpSiteUrl: wp.url || null,
        wpUsername: wp.user || null,
        ...(wp.password ? { wpAppPassword: wp.password } : {}),
        wpCategoryId: s.wpCategoryId,
        youtubeChannel: s.youtubeChannel?.trim() || null,
        localAreas: areasText.split('\n'),
        ...(designDraft ? { design: designDraft } : {}),
      })
      if (!res.ok) return void toast.error(res.error)
      toast.success('Blog settings saved')
      setDesignDraft(null)
      await load()
    })
  }

  function test() {
    startTesting(async () => {
      const r = await testBlogWordPress(clientAccountId, { url: wp.url, user: wp.user, password: wp.password })
      if (!r.ok) return void toast.error(r.error)
      setCategories(r.categories)
      toast.success(`Connected as ${r.user}`)
    })
  }

  function checkYoutube() {
    if (!s?.youtubeChannel) return
    startCheckingYt(async () => {
      const r = await testBlogYoutube(s.youtubeChannel!)
      if (!r.ok) return void toast.error(r.error)
      toast.success(
        r.count ? `Found ${r.count} videos. Latest: "${r.latest}"` : 'Channel found, but it has no public videos yet',
      )
    })
  }

  function makeDueNow() {
    startBusy(async () => {
      const r = await updateBlogSettings(clientAccountId, { makeDueNow: true })
      if (!r.ok) return void toast.error(r.error)
      toast.success('Due now: the next run (or Run now) will write a post')
      await load()
    })
  }

  function add() {
    startBusy(async () => {
      const r = await addBlogTopic(clientAccountId, topic)
      if (!r.ok) return void toast.error(r.error)
      setTopic({ topic: '', keyword: '', notes: '' })
      await load()
    })
  }

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    startBusy(async () => {
      const r = await fn()
      if (!r.ok) toast.error(r.error ?? 'Failed')
      await load()
    })

  const categoryOptions =
    categories.length > 0
      ? categories
      : s?.wpCategoryId
        ? [{ id: s.wpCategoryId, name: `Category #${s.wpCategoryId}` }]
        : []

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Blog settings</SheetTitle>
          <SheetDescription>{clientName}</SheetDescription>
        </SheetHeader>

        {!s ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-7 px-4 pb-6">
            {scheduled === false && (
              <p className="rounded-lg bg-muted/60 px-3 py-2 text-[12px] text-muted-foreground">
                Not on a schedule yet: posts are only written when you click Write this post or New post. To get posts automatically, add this
                client in Automations → Blog &amp; Social.
              </p>
            )}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <Label>How often</Label>
                <Select value={s.cadence} onValueChange={(v) => setS({ ...s, cadence: v as BlogCadence })}>
                  <SelectTrigger className="h-8 w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CADENCES.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-4">
                <p className="text-[12px] text-muted-foreground">
                  Next post due: <span className="font-medium text-foreground">{fmtDue(s.nextDueAt)}</span>
                </p>
                <Button size="sm" variant="outline" className="h-7 gap-1.5" disabled={busy} onClick={makeDueNow}>
                  <CalendarClock className="h-3.5 w-3.5" />
                  Make due now
                </Button>
              </div>
            </section>

            <section className="space-y-4 border-t border-border/60 pt-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <Label htmlFor="blog-approve-topics">Approve topics before writing</Label>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    On: when nothing is queued, a run researches keywords and stops. Nothing is written until someone approves
                    the list in Tools → Content. Off: the run picks the best keyword itself and writes.
                  </p>
                </div>
                <Switch
                  id="blog-approve-topics"
                  checked={s.approveTopicsFirst}
                  onCheckedChange={(v) => setS({ ...s, approveTopicsFirst: v })}
                />
              </div>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <Label htmlFor="blog-auto">Auto-publish</Label>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    Off: posts wait for approval in Tools → Content. Local posts are never auto-published.
                  </p>
                </div>
                <Switch id="blog-auto" checked={s.autoPublish} onCheckedChange={(v) => setS({ ...s, autoPublish: v })} />
              </div>
              <BlogDriveSwitch
                checked={driveToStore(wpNow, s.deliverToDrive)}
                hasWordPress={wpNow}
                onChange={(v) => setS({ ...s, deliverToDrive: v })}
              />
            </section>

            {SOCIAL_ENABLED && (
            <section className="space-y-2 border-t border-border/60 pt-4">
              <Label>Social channels</Label>
              <p className="text-[12px] text-muted-foreground">
                The agent writes one post per ticked channel. Channels marked Manual are written for you to copy and post
                until they are connected.
              </p>
              <div className="space-y-1.5">
                {ALL_CHANNELS.map((ch) => (
                  <label key={ch} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-muted/60 cursor-pointer">
                    <Checkbox checked={s.channels.includes(ch)} onCheckedChange={(v) => toggleChannel(ch, v === true)} />
                    <span className="text-[13px]">{CHANNEL_LABELS[ch]}</span>
                    {!CONNECTED_CHANNELS.includes(ch) && (
                      <span className="ml-auto rounded-full px-2 py-0.5 text-[10.5px] font-semibold bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-1 ring-inset ring-amber-500/25">
                        Manual
                      </span>
                    )}
                  </label>
                ))}
              </div>
            </section>
            )}

            <section className="space-y-2 border-t border-border/60 pt-4">
              <Label htmlFor="blog-local-areas">Local post areas</Label>
              <p className="text-[12px] text-muted-foreground">
                Local posts take turns with keyword posts. Each one covers one of these neighborhoods or towns and needs real
                local facts (reviews, job photos or searches that mention it). Local posts always wait for approval. One per
                line; leave empty to use the client&apos;s service area.
              </p>
              <Textarea
                id="blog-local-areas"
                rows={4}
                value={areasText}
                onChange={(e) => setAreasText(e.target.value)}
                placeholder={s.serviceAreas.length ? s.serviceAreas.join('\n') : 'Hyde Park\nSeminole Heights'}
                className="text-[13px]"
              />
            </section>

            <section ref={wordpressRef} className="space-y-2 border-t border-border/60 pt-4">
              <Label>WordPress</Label>
              <Input
                placeholder="https://example.com"
                value={wp.url}
                onChange={(e) => setWp({ ...wp, url: e.target.value })}
                className="h-8"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <Input placeholder="Username" value={wp.user} onChange={(e) => setWp({ ...wp, user: e.target.value })} className="h-8" />
                <Input
                  type="password"
                  autoComplete="new-password"
                  placeholder={s.hasWpPassword ? 'App password saved' : 'Application password'}
                  value={wp.password}
                  onChange={(e) => setWp({ ...wp, password: e.target.value })}
                  className="h-8"
                />
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" className="h-8 gap-1.5 shrink-0" disabled={testing} onClick={test}>
                  {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />}
                  Test connection
                </Button>
                <Select
                  value={s.wpCategoryId ? String(s.wpCategoryId) : NO_CATEGORY}
                  onValueChange={(v) => setS({ ...s, wpCategoryId: v === NO_CATEGORY ? null : Number(v) })}
                >
                  <SelectTrigger className="h-8 flex-1 min-w-0">
                    <SelectValue placeholder="Category" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_CATEGORY}>Default category</SelectItem>
                    {categoryOptions.map((c) => (
                      <SelectItem key={c.id} value={String(c.id)}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <p className="text-[12px] text-muted-foreground">
                Test the connection to load the site&apos;s categories. Pre-filled from Photo settings when set there.
              </p>
            </section>

            <BlogDesignSection
              key={`${clientAccountId}:${JSON.stringify(s.design)}`}
              clientAccountId={clientAccountId}
              saved={s.design}
              fallback={s.designFallback}
              onChange={onDesignChange}
            />

            <section className="space-y-2 border-t border-border/60 pt-4">
              <Label htmlFor="blog-yt">YouTube channel</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="blog-yt"
                  placeholder="https://youtube.com/@clientname"
                  value={s.youtubeChannel ?? ''}
                  onChange={(e) => setS({ ...s, youtubeChannel: e.target.value })}
                  className="h-8"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 shrink-0 gap-1.5"
                  disabled={checkingYt || !s.youtubeChannel?.trim() || !s.youtubeConfigured}
                  onClick={checkYoutube}
                >
                  {checkingYt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlaySquare className="h-3.5 w-3.5" />}
                  Check
                </Button>
              </div>
              <p className="text-[12px] text-muted-foreground">
                {s.youtubeConfigured
                  ? "The writer can embed one of this client's own videos when it fits the post. Leave empty for no videos."
                  : 'Video embeds need YOUTUBE_API_KEY on the server (YouTube Data API v3). Until then this is saved but not used.'}
              </p>
              <YoutubeConnectRow clientAccountId={clientAccountId} />
            </section>

            <section className="space-y-2 border-t border-border/60 pt-4">
              <Label>Facebook &amp; Instagram</Label>
              <MetaConnectRow clientAccountId={clientAccountId} />
            </section>

            <section className="space-y-2 border-t border-border/60 pt-4">
              <Label>Other accounts</Label>
              <p className="text-[12px] text-muted-foreground">
                Connect an account and tick its channel above. WordPress.com, Blogger and Tumblr get a short summary with a link to the
                full post.
              </p>
              <SocialConnectRows clientAccountId={clientAccountId} />
            </section>

            <section className="space-y-2 border-t border-border/60 pt-4">
              <Label>Topic queue</Label>
              <p className="text-[12px] text-muted-foreground">
                Queued topics are written first, top to bottom. With an empty queue the agent picks from the client&apos;s search
                data.
              </p>
              {s.topics.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border/60 px-3 py-3 text-center text-[12px] text-muted-foreground">
                  No queued topics.
                </p>
              ) : (
                <ul className="space-y-1">
                  {s.topics.map((t, i) => (
                    <li key={t.id} className="flex items-center gap-1.5 rounded-lg border border-border/60 px-2.5 py-1.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium">{t.topic}</p>
                        {(t.keyword || t.notes) && (
                          <p className="truncate text-[11.5px] text-muted-foreground">
                            {[t.keyword, t.notes].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        disabled={busy || i === 0}
                        onClick={() => run(() => moveBlogTopic(t.id, 'up'))}
                        aria-label="Move up"
                      >
                        <ChevronUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        disabled={busy || i === s.topics.length - 1}
                        onClick={() => run(() => moveBlogTopic(t.id, 'down'))}
                        aria-label="Move down"
                      >
                        <ChevronDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-muted-foreground hover:text-rose-600 dark:hover:text-rose-300"
                        disabled={busy}
                        onClick={() => run(() => deleteBlogTopic(t.id))}
                        aria-label="Remove topic"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="space-y-1.5 rounded-lg bg-muted/40 p-2">
                <Input
                  placeholder="Topic, e.g. Signs your AC needs repair before summer"
                  value={topic.topic}
                  onChange={(e) => setTopic({ ...topic, topic: e.target.value })}
                  className="h-8"
                />
                <div className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
                  <Input
                    placeholder="Keyword (optional)"
                    value={topic.keyword}
                    onChange={(e) => setTopic({ ...topic, keyword: e.target.value })}
                    className="h-8"
                  />
                  <Input
                    placeholder="Notes (optional)"
                    value={topic.notes}
                    onChange={(e) => setTopic({ ...topic, notes: e.target.value })}
                    className="h-8"
                  />
                  <Button size="sm" className="h-8 gap-1" disabled={busy || !topic.topic.trim()} onClick={add}>
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </Button>
                </div>
              </div>
            </section>

            <Button className="w-full" disabled={saving} onClick={save}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Save
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
