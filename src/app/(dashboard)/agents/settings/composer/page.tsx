import { redirect } from 'next/navigation'
import { getComposerAgent } from '@/lib/agents/client-updates/composer-agent'

export const dynamic = 'force-dynamic'

export default async function ComposerSettingsRedirect() {
  // Composer config moved into the generic Global Agents listing.
  const composer = await getComposerAgent()
  redirect(`/agents/global/${composer.id}/settings`)
}
