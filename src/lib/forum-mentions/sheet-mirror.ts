import type { LogInput } from './log'
import { outboundAllowed } from "@/lib/platform/outbound";

// Best-effort mirror of a new mention into the client's "Forum Mentions"
// Google Sheet tab via the existing n8n webhooks. NEVER throws — the DB row is
// the source of truth; the sheet is a human-facing convenience. Silent no-op
// when N8N_SHEETS_WEBHOOK_BASE is unset.
export async function mirrorToSheet(clientAccountId: string, row: LogInput): Promise<void> {
  const base = process.env.N8N_SHEETS_WEBHOOK_BASE
  if (!base) return
  if (!outboundAllowed('drive', clientAccountId)) return
  try {
    await fetch(`${base.replace(/\/$/, '')}/webhook/sheet-values-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientAccountId,
        tab: 'Forum Mentions',
        row: [
          new Date().toISOString().slice(0, 10),
          row.platform === 'REDDIT' ? 'Reddit' : 'Facebook Group',
          row.threadUrl,
          row.snippet,
          row.service ?? '',
          row.city ?? '',
          'FALSE',
          'FALSE',
          row.query ?? '',
        ],
      }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch (err) {
    console.error('[forum-mentions] sheet mirror failed:', err)
  }
}
