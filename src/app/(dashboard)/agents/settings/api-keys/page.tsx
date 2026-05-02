import { redirect } from 'next/navigation'

// Old route — content moved to /agents/settings (unified AI Settings page).
export default function ApiKeysRedirect() {
  redirect('/agents/settings#api-keys')
}
