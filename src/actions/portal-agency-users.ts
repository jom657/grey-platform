"use server";

// Agency portal actions for the agency's own people (Settings → Team). The agency id always comes
// from the session (portalAuth / requirePortalWrite), never the input; a user or invite id of
// another agency is "Forbidden". Every write goes through the invite lib (src/lib/agencies/invites.ts),
// and every deactivation through removeAgencyUser. Email is off until launch: the link is shown to
// copy, and "Email invite" only sends when safe mode allows it.
import { revalidatePath } from "next/cache";
import { portalAuth } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { sendEmail, TEAM_EMAIL } from "@/lib/email";
import { outboundAllowed } from "@/lib/platform/outbound";
import { platformSender } from "@/lib/platform/sender";
import { getAgencyBrand } from "@/lib/platform/agency-brand";
import { AgencyInviteEmail } from "@/lib/email-templates/agency-invite";
import { withEmailBrand } from "@/lib/email-templates/base-layout";
import {
  INVITE_TTL_MS,
  agencyOwnsInvite,
  cancelAgencyInvite,
  createAgencyInvite,
  findAgencyUser,
  listAgencyUsers,
  removeAgencyUser,
  resendAgencyInvite,
  setAgencyOwner,
  type AgencyUserRow,
} from "@/lib/agencies/invites";

const FORBIDDEN = "Forbidden";
const SAFE_MODE_MESSAGE = "Email is switched off for now. Copy the link and send it yourself.";
const NO_SENDER_MESSAGE = "Email isn't set up yet. Copy the link and send it yourself.";
const SEND_FAILED = "Couldn't send the email. Copy the link and send it yourself.";

type LinkResult = { ok: true; url: string; userId?: string } | { ok: false; error: string; url?: string };
type Done = { ok: true } | { ok: false; error: string };

function refresh() {
  try {
    revalidatePath("/portal/settings");
  } catch {
    // Outside a request scope.
  }
}

/** Read: the session's agency's people. A read-only team MEMBER can see them. */
export async function listPortalAgencyUsers(): Promise<AgencyUserRow[]> {
  const me = await portalAuth();
  if (!me) return [];
  return listAgencyUsers(me.agencyId);
}

export async function invitePortalAgencyUser(input: { email: string; name: string }): Promise<LinkResult> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  const r = await createAgencyInvite(gate.me.agencyId, { email: input?.email, name: input?.name }, gate.me.userId);
  if (!r.ok) return r;
  refresh();
  return { ok: true, url: r.url, userId: r.userId };
}

export async function emailPortalAgencyInvite(userId: string): Promise<LinkResult> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  const { agencyId, userId: actorId } = gate.me;
  const person = await findAgencyUser(agencyId, userId);
  if (!person) return { ok: false, error: FORBIDDEN };
  if (person.isActive) return { ok: false, error: "Already on your team." };
  // Check first: a refused send must not cancel a link someone already copied.
  if (!outboundAllowed("email", person.email)) return { ok: false, error: SAFE_MODE_MESSAGE };
  // Same for a missing platform sender: nothing is touched when the mail can't go out.
  let hasSender = false;
  try {
    hasSender = !!(await platformSender());
  } catch {
    hasSender = false;
  }
  if (!hasSender) return { ok: false, error: NO_SENDER_MESSAGE };
  const r = await resendAgencyInvite(agencyId, person.id, actorId);
  if (!r.ok) return r;
  const brand = await getAgencyBrand(agencyId);
  let sent = false;
  try {
    const result = await sendEmail({
      to: person.email,
      subject: `You're invited to join ${brand.name}`,
      react: withEmailBrand(
        AgencyInviteEmail({
          recipientName: person.name ?? undefined,
          agencyName: brand.name,
          logoUrl: brand.logoUrl,
          joinUrl: r.url,
          expiresInDays: Math.round(INVITE_TTL_MS / 86_400_000),
        }),
        brand,
      ),
      // Agency users get team mail: the grey sender in the platform's name (the brand above is the
      // agency's). Team mail has no 7-day notice, so there is no kind to set.
      context: TEAM_EMAIL,
    });
    sent = result.success;
  } catch (err) {
    console.error("[agency-invite] email failed:", err instanceof Error ? err.message : err);
  }
  refresh();
  // The old link was replaced either way, so a failed send still hands back the new one.
  return sent ? { ok: true, url: r.url } : { ok: false, error: SEND_FAILED, url: r.url };
}

export async function resendPortalAgencyInvite(userId: string): Promise<LinkResult> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  if (!(await findAgencyUser(gate.me.agencyId, userId))) return { ok: false, error: FORBIDDEN };
  const r = await resendAgencyInvite(gate.me.agencyId, userId, gate.me.userId);
  if (!r.ok) return r;
  refresh();
  return { ok: true, url: r.url };
}

export async function cancelPortalAgencyInvite(inviteId: string): Promise<Done> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  if (!(await agencyOwnsInvite(gate.me.agencyId, inviteId))) return { ok: false, error: FORBIDDEN };
  const r = await cancelAgencyInvite(gate.me.agencyId, inviteId);
  if (r.ok) refresh();
  return r;
}

export async function removePortalAgencyUser(userId: string): Promise<Done> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  if (!(await findAgencyUser(gate.me.agencyId, userId))) return { ok: false, error: FORBIDDEN };
  const r = await removeAgencyUser(gate.me.agencyId, userId, gate.me.userId);
  if (r.ok) refresh();
  return r;
}

/** Hands the agency's ownership to one of its own people (everyone else becomes staff). */
export async function makePortalAgencyOwner(userId: string): Promise<Done> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  if (!(await findAgencyUser(gate.me.agencyId, userId))) return { ok: false, error: FORBIDDEN };
  const r = await setAgencyOwner(gate.me.agencyId, userId);
  if (r.ok) refresh();
  return r;
}
