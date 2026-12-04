'use client'

import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'

/** Blog settings: also save each post to the client's Drive. Always on (and locked) when there is no WordPress site. */
export function BlogDriveSwitch({
  checked,
  hasWordPress,
  onChange,
}: {
  checked: boolean
  hasWordPress: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor="blog-drive">Also save each post to the client&apos;s Drive</Label>
        {!hasWordPress && (
          <p className="mt-1 text-[12px] text-muted-foreground">On automatically: this client has no WordPress site connected.</p>
        )}
      </div>
      <Switch id="blog-drive" checked={hasWordPress ? checked : true} disabled={!hasWordPress} onCheckedChange={onChange} />
    </div>
  )
}
