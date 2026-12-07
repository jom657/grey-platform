// Who the monthly report email goes to. send.ts sends to exactly this list, and the client pages show the
// same list in the send dialog, so what the agency confirms is who gets the email.
// Kept apart from send.ts so the pages don't load the email stack.
import { findBlockedRecipients } from "@/lib/agencies/recipients";

export type ReportRecipients = { contact: string | null; cc: string[] };

/** Trimmed contact email, then the cc emails without blanks or repeats (compared lowercase). */
export function dedupeRecipients(contactEmail: string | null | undefined, ccEmails: readonly string[] | null | undefined): ReportRecipients {
  const contact = contactEmail?.trim() || null;
  const seen = new Set(contact ? [contact.toLowerCase()] : []);
  const cc: string[] = [];
  for (const raw of ccEmails ?? []) {
    const e = raw.trim();
    if (!e || seen.has(e.toLowerCase())) continue;
    seen.add(e.toLowerCase());
    cc.push(e);
  }
  return { contact, cc };
}

/**
 * Leaves out addresses sendEmail would drop (another agency's clients). `contactBlocked` means the email
 * can't go at all. Throws when the check fails (send.ts turns that into a refusal).
 */
export async function filterBlockedRecipients(
  agencyId: string,
  r: ReportRecipients,
  find: typeof findBlockedRecipients = findBlockedRecipients,
): Promise<ReportRecipients & { contactBlocked: boolean }> {
  if (!r.contact) return { contact: null, cc: [], contactBlocked: false };
  const blocked = await find([r.contact, ...r.cc], agencyId);
  return { contact: r.contact, cc: r.cc.filter((e) => !blocked.has(e.toLowerCase())), contactBlocked: blocked.has(r.contact.toLowerCase()) };
}

/** The send dialog's list: contact first, then cc, as send.ts would send it. Empty when it can't be sent. */
export async function reportEmailRecipients(
  agencyId: string,
  client: { contactEmail: string | null; ccEmails: readonly string[] | null },
  find: typeof findBlockedRecipients = findBlockedRecipients,
): Promise<string[]> {
  const r = dedupeRecipients(client.contactEmail, client.ccEmails);
  if (!r.contact) return [];
  try {
    const f = await filterBlockedRecipients(agencyId, r, find);
    return f.contactBlocked ? [] : [r.contact, ...f.cc];
  } catch (e) {
    // The send re-checks and refuses if it must; the dialog falls back to the cleaned list.
    console.error("[monthly-report] recipient check failed:", e instanceof Error ? e.message : e);
    return [r.contact, ...r.cc];
  }
}
