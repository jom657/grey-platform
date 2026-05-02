import { redirect } from 'next/navigation'

// Old route — content moved to /agents/settings (unified AI Settings page).
export default function ModelsRedirect() {
  redirect('/agents/settings#available-models')
}
