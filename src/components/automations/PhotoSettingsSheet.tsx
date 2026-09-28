'use client'

import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Loader2, Plus, Trash2, PlugZap, ExternalLink } from 'lucide-react'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { getPhotoSettings, updatePhotoSettings, testPhotoWordPress } from '@/actions/photos'

type Settings = Awaited<ReturnType<typeof getPhotoSettings>>
type Loc = { city: string; state: string; lat: string; lng: string }

function toLocs(s: Settings): Loc[] {
  return s.locations.map((l) => ({ city: l.city, state: l.state, lat: String(l.lat), lng: String(l.lng) }))
}

// Per-client settings for the Photo Optimization automation. Opened from the
// gear icon on a row of Automations → Photo Optimization → Clients.
export function PhotoSettingsSheet({
  clientAccountId,
  clientName,
  open,
  onOpenChange,
}: {
  clientAccountId: string
  clientName: string
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const [s, setS] = useState<Settings | null>(null)
  const [locs, setLocs] = useState<Loc[]>([])
  const [folder, setFolder] = useState('')
  const [wp, setWp] = useState({ url: '', user: '', password: '', pageId: '' })
  const [saving, startSaving] = useTransition()
  const [testing, startTesting] = useTransition()

  useEffect(() => {
    if (!open) return
    getPhotoSettings(clientAccountId).then((r) => {
      setS(r)
      setFolder(r.photosFolderId ?? '')
      setLocs(toLocs(r))
      setWp({ url: r.wpSiteUrl ?? '', user: r.wpUsername ?? '', password: '', pageId: r.wpGalleryPageId ? String(r.wpGalleryPageId) : '' })
    })
  }, [open, clientAccountId])

  const setLoc = (i: number, patch: Partial<Loc>) => setLocs(locs.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  function save() {
    if (!s) return
    startSaving(async () => {
      const res = await updatePhotoSettings(clientAccountId, {
        autoPublish: s.autoPublish,
        maxPerRun: s.maxPerRun,
        photosFolder: folder || null,
        locations: locs
          .filter((l) => l.city.trim())
          .map((l) => ({
            city: l.city,
            state: l.state,
            // Coordinates only count as manual when both are filled; blank → geocode on save.
            ...(l.lat.trim() && l.lng.trim() ? { lat: Number(l.lat), lng: Number(l.lng) } : {}),
          })),
        wpSiteUrl: wp.url || null,
        wpUsername: wp.user || null,
        ...(wp.password ? { wpAppPassword: wp.password } : {}),
        wpGalleryPageId: wp.pageId ? Number(wp.pageId) : null,
      })
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success('Photo settings saved')
      const fresh = await getPhotoSettings(clientAccountId)
      setS(fresh)
      setLocs(toLocs(fresh))
      setWp((w) => ({ ...w, password: '' }))
    })
  }

  function test() {
    startTesting(async () => {
      const r = await testPhotoWordPress(clientAccountId)
      if (r.ok) toast.success(`Connected as ${r.user}${r.pageTitle ? ` · gallery page "${r.pageTitle}"` : ''}`)
      else toast.error(r.error)
    })
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Photo settings</SheetTitle>
          <SheetDescription>{clientName}</SheetDescription>
        </SheetHeader>

        {!s ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-7 px-4 pb-6">
            <section className="space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <Label htmlFor="photo-auto">Auto-publish</Label>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    Off: picks wait for approval in Tools → GBP → Photos.
                  </p>
                </div>
                <Switch id="photo-auto" checked={s.autoPublish} onCheckedChange={(v) => setS({ ...s, autoPublish: v })} />
              </div>
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="photo-max">Max photos per run</Label>
                <Input
                  id="photo-max"
                  type="number"
                  min={1}
                  max={10}
                  className="h-8 w-20 tabular-nums"
                  value={s.maxPerRun}
                  onChange={(e) => setS({ ...s, maxPerRun: Number(e.target.value) })}
                />
              </div>
            </section>

            <section className="space-y-2">
              <Label htmlFor="photo-folder">Photos folder</Label>
              <Input
                id="photo-folder"
                placeholder="Drive folder link (blank = automatic)"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                className="h-8"
              />
              <p className="text-[12px] text-muted-foreground">
                {s.resolvedFolderId ? (
                  <>
                    Scanning{' '}
                    <a
                      className="inline-flex items-center gap-0.5 text-primary hover:underline"
                      target="_blank"
                      rel="noreferrer"
                      href={`https://drive.google.com/drive/folders/${s.resolvedFolderId}`}
                    >
                      this folder <ExternalLink className="h-3 w-3" />
                    </a>
                    {s.photosFolderId ? '' : ' ("Project Photos" if it exists, else the project folder).'}
                  </>
                ) : (
                  'No Drive folder found for this client yet. Paste one above.'
                )}
              </p>
            </section>

            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Service-area locations</Label>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1"
                  onClick={() => setLocs([...locs, { city: '', state: '', lat: '', lng: '' }])}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </Button>
              </div>
              <p className="text-[12px] text-muted-foreground">
                Used for geotags and file names. Leave latitude/longitude blank to look them up on save.
              </p>
              {locs.map((l, i) => (
                <div key={i} className="grid grid-cols-[1fr_52px_1fr_1fr_32px] gap-1.5">
                  <Input placeholder="City" value={l.city} onChange={(e) => setLoc(i, { city: e.target.value })} className="h-8" />
                  <Input
                    placeholder="ST"
                    maxLength={2}
                    value={l.state}
                    onChange={(e) => setLoc(i, { state: e.target.value.toUpperCase() })}
                    className="h-8"
                  />
                  <Input placeholder="Lat" value={l.lat} onChange={(e) => setLoc(i, { lat: e.target.value })} className="h-8 tabular-nums" />
                  <Input placeholder="Lng" value={l.lng} onChange={(e) => setLoc(i, { lng: e.target.value })} className="h-8 tabular-nums" />
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-muted-foreground hover:text-rose-600 dark:hover:text-rose-300"
                    onClick={() => setLocs(locs.filter((_, j) => j !== i))}
                    aria-label="Remove location"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </section>

            <section className="space-y-2">
              <Label>WordPress gallery (optional)</Label>
              <Input
                placeholder={s.websiteSuggestion ?? 'https://example.com'}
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
              <Input
                placeholder="Gallery page ID"
                inputMode="numeric"
                value={wp.pageId}
                onChange={(e) => setWp({ ...wp, pageId: e.target.value.replace(/\D/g, '') })}
                className="h-8"
              />
              <p className="text-[12px] text-muted-foreground">
                Photos are added to the first gallery block on that page. Without a page ID they only go to the media library.
              </p>
              <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={testing || !s.hasWpPassword} onClick={test}>
                {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />}
                Test saved connection
              </Button>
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
