'use client'

import { useState, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Upload, Link, FileText } from 'lucide-react'
import { createDocument } from '@/actions/agents/knowledge'

interface Props {
  clientId: string
}

export function KnowledgeUploadForm({ clientId }: Props) {
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState<'file' | 'url' | 'paste'>('file')
  const [loading, setLoading] = useState(false)

  const [url, setUrl] = useState('')
  const [urlTitle, setUrlTitle] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [pasteTitle, setPasteTitle] = useState('')

  const handleFileSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const file = fileRef.current?.files?.[0]
    if (!file) { toast.error('Select a file first'); return }

    setLoading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('clientId', clientId)
      fd.append('title', file.name)

      const res = await fetch('/api/agents/knowledge/upload', { method: 'POST', body: fd })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error ?? 'Upload failed'); return }

      toast.success('File queued for ingestion')
      if (fileRef.current) fileRef.current.value = ''
      router.refresh()
    } finally {
      setLoading(false)
    }
  }

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!url) return
    setLoading(true)
    try {
      const result = await createDocument({
        clientId,
        sourceType: 'URL',
        sourceRef: url,
        title: urlTitle || url,
      })
      if ('error' in result) { toast.error(result.error as string); return }
      toast.success('URL queued for ingestion')
      setUrl(''); setUrlTitle('')
      router.refresh()
    } finally {
      setLoading(false)
    }
  }

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pasteText.trim()) return
    setLoading(true)
    try {
      const result = await createDocument({
        clientId,
        sourceType: 'PASTED',
        sourceRef: pasteText,
        title: pasteTitle || 'Pasted text',
      })
      if ('error' in result) { toast.error(result.error as string); return }
      toast.success('Text queued for ingestion')
      setPasteText(''); setPasteTitle('')
      router.refresh()
    } finally {
      setLoading(false)
    }
  }

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
      <TabsList>
        <TabsTrigger value="file"><Upload className="w-3.5 h-3.5 mr-1.5" />File</TabsTrigger>
        <TabsTrigger value="url"><Link className="w-3.5 h-3.5 mr-1.5" />URL</TabsTrigger>
        <TabsTrigger value="paste"><FileText className="w-3.5 h-3.5 mr-1.5" />Paste</TabsTrigger>
      </TabsList>

      <TabsContent value="file">
        <form onSubmit={handleFileSubmit} className="space-y-3 mt-3">
          <div className="space-y-1">
            <Label>File (PDF, DOCX, XLSX, TXT — max 50 MB)</Label>
            <Input ref={fileRef} type="file"
              accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv" />
          </div>
          <Button type="submit" disabled={loading}>{loading ? 'Uploading…' : 'Upload'}</Button>
        </form>
      </TabsContent>

      <TabsContent value="url">
        <form onSubmit={handleUrlSubmit} className="space-y-3 mt-3">
          <div className="space-y-1">
            <Label>URL</Label>
            <Input value={url} onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/page" type="url" required />
          </div>
          <div className="space-y-1">
            <Label>Title (optional)</Label>
            <Input value={urlTitle} onChange={(e) => setUrlTitle(e.target.value)}
              placeholder="Page title" />
          </div>
          <Button type="submit" disabled={loading}>{loading ? 'Adding…' : 'Add URL'}</Button>
        </form>
      </TabsContent>

      <TabsContent value="paste">
        <form onSubmit={handlePasteSubmit} className="space-y-3 mt-3">
          <div className="space-y-1">
            <Label>Title</Label>
            <Input value={pasteTitle} onChange={(e) => setPasteTitle(e.target.value)}
              placeholder="My notes" />
          </div>
          <div className="space-y-1">
            <Label>Text</Label>
            <Textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)}
              placeholder="Paste any text content here…" rows={6} required />
          </div>
          <Button type="submit" disabled={loading}>{loading ? 'Adding…' : 'Add Text'}</Button>
        </form>
      </TabsContent>
    </Tabs>
  )
}
