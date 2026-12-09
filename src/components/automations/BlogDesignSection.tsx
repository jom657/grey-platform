'use client'

import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Loader2, Wand2, Copy, ChevronRight, AlertTriangle } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { detectBlogBrand, previewBlogPalette } from '@/actions/blog'
import type { BlogDesign, Palette } from '@/lib/blog/template/brand'
import type { BrandResult, PaletteResult } from '@/lib/blog/settings-tools'

/** The server actions the section calls: the team's by default, the portal passes its own. */
export type BlogDesignActions = {
  detect: (clientAccountId: string) => Promise<BrandResult>
  preview: (design: BlogDesign) => Promise<PaletteResult>
}

const teamDesignActions: BlogDesignActions = { detect: detectBlogBrand, preview: previewBlogPalette }

const HEX = /^#[0-9a-fA-F]{6}$/

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <Label className="text-[12px] text-muted-foreground">{label}</Label>
      <div className="flex items-center gap-1.5">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={HEX.test(value) ? value : '#000000'}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="h-8 w-9 shrink-0 cursor-pointer rounded-md border border-border/60 bg-transparent p-0.5"
        />
        <Input value={value} onChange={(e) => onChange(e.target.value.trim())} className="h-8 font-mono text-xs" placeholder="#231129" />
      </div>
    </div>
  )
}

/** A miniature of the template in this palette: intro panel + button, dark "key" callout, note callout. */
function PaletteSample({ p }: { p: Palette }) {
  return (
    <div className="space-y-2 rounded-lg border border-border/60 bg-white p-3 [color-scheme:light]">
      <div style={{ background: p.tint, borderLeft: `5px solid ${p.accent}`, borderRadius: 4, padding: '10px 12px' }}>
        <div style={{ color: p.accentText, fontWeight: 800, fontSize: 13, textTransform: 'uppercase' }}>The article&apos;s promise</div>
        <div style={{ color: p.ink, fontSize: 12, margin: '4px 0 8px' }}>The dek, three to five sentences of plain copy.</div>
        <span
          style={{ background: p.accent, color: p.onAccent, fontWeight: 700, fontSize: 11, padding: '5px 10px', borderRadius: 4, textTransform: 'uppercase' }}
        >
          Call (208) 555-0100
        </span>
      </div>
      <div style={{ background: p.dark, borderRadius: 4, padding: '8px 12px' }}>
        <div style={{ color: p.accent, fontSize: 9, fontWeight: 700, letterSpacing: 1.2, textTransform: 'uppercase' }}>Quick check</div>
        <div style={{ color: '#FFFFFF', fontSize: 12 }}>The dark callout, one per post.</div>
      </div>
      <div style={{ background: p.tint, border: `1px solid ${p.line}`, borderLeft: `4px solid ${p.accent}`, borderRadius: 4, padding: '8px 12px' }}>
        <div style={{ color: p.dark, fontSize: 10, fontWeight: 700, textTransform: 'uppercase' }}>Heads up</div>
        <div style={{ color: p.ink, fontSize: 12 }}>
          A note callout with a <span style={{ color: p.accentText, fontWeight: 700 }}>link</span>.
        </div>
      </div>
    </div>
  )
}

/**
 * Blog settings → Design: the agency blog template for this client. Brand colours
 * (detected from the site or typed), the CTA micro lines and trust pills, and the
 * one-time site CSS. `onChange` reports the edited design to the sheet's Save.
 */
export function BlogDesignSection({
  clientAccountId,
  saved,
  fallback,
  onChange,
  actions = teamDesignActions,
}: {
  actions?: BlogDesignActions
  clientAccountId: string
  saved: BlogDesign | null
  fallback: BlogDesign
  onChange: (d: BlogDesign | null) => void
}) {
  const start = saved ?? fallback
  const [d, setD] = useState<BlogDesign>(start)
  const [trust, setTrust] = useState((start.trust ?? []).join(', '))
  const [touched, setTouched] = useState(false)
  const [palette, setPalette] = useState<Palette | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [css, setCss] = useState('')
  const [showCss, setShowCss] = useState(false)
  const [detecting, startDetect] = useTransition()

  const set = (patch: Partial<BlogDesign>) => {
    setD((x) => ({ ...x, ...patch, source: patch.source ?? 'manual' }))
    setTouched(true)
  }

  const hexOk = HEX.test(d.accent) && HEX.test(d.dark)
  useEffect(() => {
    if (!hexOk) return
    const t = setTimeout(() => {
      actions.preview(d).then((r) => {
        if (r.ok) {
          setPalette(r.palette)
          setCss(r.siteCss)
          setProblem(null)
        } else {
          setPalette(null)
          setProblem(r.error)
        }
      })
    }, 250)
    return () => clearTimeout(t)
  }, [d, hexOk, actions])
  const shownPalette = hexOk ? palette : null
  const shownProblem = hexOk ? problem : 'Colours must be 6-digit hex values, e.g. #231129'

  useEffect(() => {
    if (!touched) return
    onChange({
      ...d,
      trust: trust
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 5),
    })
  }, [d, trust, touched, onChange])

  const detect = () =>
    startDetect(async () => {
      const r = await actions.detect(clientAccountId)
      if (!r.ok) return void toast.error(r.error)
      set({ ...(r.accent ? { accent: r.accent } : {}), ...(r.dark ? { dark: r.dark } : {}), source: 'site' })
      toast.success(`Found ${r.found.length} colour${r.found.length === 1 ? '' : 's'} on the site. Check the sample, then Save.`)
    })

  return (
    <section className="space-y-3 border-t border-border/60 pt-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Label>Blog design</Label>
          <p className="mt-1 text-[12px] text-muted-foreground">
            The agency blog template in this client&apos;s colours. Brand colour is for fills and borders; the app derives a
            readable text shade and refuses colours that fail contrast.
            {!saved && ' Not saved yet: posts use the colours below until you save.'}
          </p>
        </div>
        <Button size="sm" variant="outline" className="h-8 shrink-0 gap-1.5" disabled={detecting} onClick={detect}>
          {detecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
          Detect from site
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <ColorField label="Brand colour (accent)" value={d.accent} onChange={(v) => set({ accent: v })} />
        <ColorField label="Dark (panels, CTA band)" value={d.dark} onChange={(v) => set({ dark: v })} />
      </div>

      {shownPalette ? (
        <PaletteSample p={shownPalette} />
      ) : (
        shownProblem && (
          <p className="flex items-start gap-1.5 text-[12px] text-rose-700 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {shownProblem}
          </p>
        )
      )}

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-[12px] text-muted-foreground">Under the call button</Label>
          <Input value={d.micro1 ?? ''} onChange={(e) => set({ micro1: e.target.value })} placeholder="Serving Sandpoint and North Idaho" className="h-8 text-xs" />
        </div>
        <div className="space-y-1">
          <Label className="text-[12px] text-muted-foreground">Under the second button</Label>
          <Input value={d.micro2 ?? ''} onChange={(e) => set({ micro2: e.target.value })} placeholder="No obligation, no pressure" className="h-8 text-xs" />
        </div>
        <div className="space-y-1">
          <Label className="text-[12px] text-muted-foreground">Second button (intro)</Label>
          <Input value={d.secondaryLabel ?? ''} onChange={(e) => set({ secondaryLabel: e.target.value })} placeholder="Get a Free Estimate" className="h-8 text-xs" />
        </div>
        <div className="space-y-1">
          <Label className="text-[12px] text-muted-foreground">Second button (closing)</Label>
          <Input
            value={d.secondaryLabelFooter ?? ''}
            onChange={(e) => set({ secondaryLabelFooter: e.target.value })}
            placeholder="Request a Free Quote"
            className="h-8 text-xs"
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label className="text-[12px] text-muted-foreground">Trust pills in the closing panel (comma separated, real claims only)</Label>
        <Input
          value={trust}
          onChange={(e) => {
            setTrust(e.target.value)
            setTouched(true)
          }}
          placeholder="Family Owned, Licensed and Insured, 24/7 Emergency Service"
          className="h-8 text-xs"
        />
      </div>
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <div className="space-y-1">
          <Label className="text-[12px] text-muted-foreground">Contact / estimate page (blank = found on the site)</Label>
          <Input value={d.quoteUrl ?? ''} onChange={(e) => set({ quoteUrl: e.target.value || null })} placeholder="https://client.com/contact-us/" className="h-8 text-xs" />
        </div>
        <div className="space-y-1">
          <Label className="text-[12px] text-muted-foreground">Wrapper class</Label>
          <Input value={d.wrapperClass ?? 'mm-post'} onChange={(e) => set({ wrapperClass: e.target.value })} className="h-8 w-28 font-mono text-xs" />
        </div>
      </div>

      <div className="rounded-lg border border-border/60">
        <button
          type="button"
          onClick={() => setShowCss((s) => !s)}
          className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[12px] font-medium text-muted-foreground hover:text-foreground"
        >
          <ChevronRight className={`h-3.5 w-3.5 transition-transform ${showCss ? 'rotate-90' : ''}`} />
          Site CSS, once per site (font + theme overrides)
        </button>
        {showCss && (
          <div className="space-y-2 border-t border-border/60 p-3">
            <p className="text-[11.5px] text-muted-foreground">
              Paste into the client&apos;s WordPress: Appearance → Customize → Additional CSS, with the <code>@import</code> as the
              very first line. Posts look right without it, just in the theme&apos;s font.
            </p>
            <pre className="max-h-48 overflow-auto rounded-md bg-muted/50 p-2 font-mono text-[11px] leading-relaxed">{css}</pre>
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1.5 text-[12px]"
              disabled={!css}
              onClick={() => {
                void navigator.clipboard.writeText(css)
                toast.success('Site CSS copied')
              }}
            >
              <Copy className="h-3 w-3" /> Copy CSS
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}
