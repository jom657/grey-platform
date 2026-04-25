import { Badge } from '@/components/ui/badge'

const config = {
  QUEUED:     { label: 'Queued',     variant: 'secondary' },
  PROCESSING: { label: 'Processing', variant: 'default'   },
  READY:      { label: 'Ready',      variant: 'success'   },
  FAILED:     { label: 'Failed',     variant: 'destructive'},
} as const

export function DocumentStatusBadge({ status }: { status: string }) {
  const c = config[status as keyof typeof config] ?? { label: status, variant: 'secondary' }
  return (
    <Badge variant={c.variant as 'secondary' | 'default' | 'destructive' | 'outline'}>
      {c.label}
    </Badge>
  )
}
