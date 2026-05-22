'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { createApiKey } from '@/actions/agents/api-keys'

export function ApiKeyForm({ onSuccess }: { onSuccess?: () => void }) {
  const router = useRouter()
  const [provider, setProvider] = useState<
    'ANTHROPIC' | 'OPENAI' | 'OPENROUTER' | 'GOOGLE'
  >('ANTHROPIC')
  const [keyName, setKeyName] = useState('')
  const [key, setKey] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const result = await createApiKey({ provider, keyName, key, isDefault })
      if ('error' in result) {
        toast.error(result.error as string)
        return
      }
      toast.success('API key saved')
      setKeyName('')
      setKey('')
      setIsDefault(false)
      router.refresh()
      onSuccess?.()
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1">
        <Label>Provider</Label>
        <Select
          value={provider}
          onValueChange={(v) => setProvider(v as typeof provider)}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ANTHROPIC">Anthropic</SelectItem>
            <SelectItem value="OPENAI">OpenAI</SelectItem>
            <SelectItem value="OPENROUTER">OpenRouter</SelectItem>
            <SelectItem value="GOOGLE">Google (Gemini · image)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label>Key Label</Label>
        <Input
          value={keyName}
          onChange={(e) => setKeyName(e.target.value)}
          placeholder="e.g. Production Key"
          required
        />
      </div>

      <div className="space-y-1">
        <Label>API Key</Label>
        <Input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="sk-ant-..."
          required
        />
        <p className="text-xs text-muted-foreground">
          Key is encrypted before storage and cannot be read back.
        </p>
      </div>

      <div className="flex items-center gap-2">
        <Checkbox
          id="isDefault"
          checked={isDefault}
          onCheckedChange={(v) => setIsDefault(Boolean(v))}
        />
        <Label htmlFor="isDefault">Set as default for this provider</Label>
      </div>

      <Button type="submit" disabled={loading}>
        {loading ? 'Saving...' : 'Save Key'}
      </Button>
    </form>
  )
}
