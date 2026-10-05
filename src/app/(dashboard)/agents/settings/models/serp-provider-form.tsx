'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Search } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { setSerpProviderSetting } from '@/actions/agents/serp-settings'

// Providers the serp_search MCP tool actually routes to
// (src/lib/serp/providers/*). Adding one here means adding an adapter there.
const SERP_PROVIDERS: Array<{ value: string; label: string }> = [
  { value: 'DATAFORSEO', label: 'DataForSEO (default)' },
  { value: 'MCP_SCRAPER', label: 'MCP Scraper' },
]

export function SerpProviderForm({ defaultProvider }: { defaultProvider: string }) {
  const [provider, setProvider] = useState<string>(defaultProvider)
  const [pending, startTransition] = useTransition()

  const dirty = provider !== defaultProvider

  function handleSave() {
    startTransition(async () => {
      try {
        const res = await setSerpProviderSetting(provider)
        if (!res.ok) {
          toast.error(res.error ?? 'Failed to save')
          return
        }
        toast.success('SERP provider updated')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to save')
      }
    })
  }

  return (
    <Card className="!py-0 overflow-hidden relative">
      <div
        className="pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full blur-3xl opacity-50 bg-accent/15"
        aria-hidden
      />
      <div className="relative p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/12 text-accent ring-1 ring-inset ring-accent/25 shrink-0">
            <Search className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
              SERP provider · Admin
            </p>
            <h2 className="text-[16px] font-semibold tracking-tight">Search provider</h2>
            <p className="text-[12px] text-muted-foreground mt-1">
              Used by the <code>serp_search</code> MCP tool (e.g. the Forum Mentions Finder)
              when a caller doesn&apos;t override it. Each provider&apos;s credentials live in
              its env vars (<code>DATAFORSEO_LOGIN</code>/<code>DATAFORSEO_PASSWORD</code>,
              <code>MCP_SCRAPER_KEY</code>).
            </p>
          </div>
        </div>

        <div className="space-y-1.5 sm:max-w-xs">
          <Label htmlFor="serp-provider">Provider</Label>
          <Select value={provider} onValueChange={setProvider}>
            <SelectTrigger id="serp-provider" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SERP_PROVIDERS.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center justify-end gap-2">
          <Button onClick={handleSave} disabled={pending || !dirty}>
            {pending ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </div>
    </Card>
  )
}
