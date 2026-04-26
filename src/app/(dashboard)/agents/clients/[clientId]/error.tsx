'use client'

import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { AlertTriangle } from 'lucide-react'
import { useRouter } from 'next/navigation'

export default function ClientError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const router = useRouter()

  useEffect(() => {
    console.error('[agents/client] error boundary caught:', error)
  }, [error])

  return (
    <div className="flex flex-col items-center justify-center min-h-[400px] gap-4 p-8 text-center">
      <AlertTriangle className="w-10 h-10 text-destructive" />
      <div>
        <h2 className="text-lg font-semibold">Client page error</h2>
        <p className="text-sm text-muted-foreground mt-1 max-w-sm">
          {error.message ?? 'Failed to load this client page.'}
        </p>
        {error.digest && (
          <p className="text-xs text-muted-foreground mt-1">Error ID: {error.digest}</p>
        )}
      </div>
      <div className="flex gap-2">
        <Button onClick={reset} variant="outline" size="sm">Try again</Button>
        <Button onClick={() => router.push('/agents')} variant="ghost" size="sm">Back to Agents</Button>
      </div>
    </div>
  )
}
