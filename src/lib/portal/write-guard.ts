// The one gate in front of every portal write (server actions and route
// handlers). It refuses a team MEMBER working in an agency's portal (only an
// active ADMIN or MANAGER may change data there), so a read-only viewer can't
// change data or trigger email or messages. A test
// (src/actions/__tests__/portal-write-guard.test.ts) enumerates the portal's
// actions and routes and fails if one doesn't call it.
import { portalAuth, type PortalContext } from "@/lib/auth";

import { TEAM_READ_ONLY } from "./read-only";

export { TEAM_READ_ONLY };

type PortalWriter = PortalContext & { canWrite: true };

export async function requirePortalWrite(): Promise<{ ok: true; me: PortalWriter } | { ok: false; error: string }> {
  const me = await portalAuth();
  if (!me) return { ok: false, error: "Please sign in again." };
  if (!me.canWrite) return { ok: false, error: TEAM_READ_ONLY };
  return { ok: true, me: me as PortalWriter };
}

// For agent chats only: any signed-in portal viewer, a team MEMBER included.
// It does NOT check the role. The caller must check canWriteInChat(me, access)
// (src/lib/agency-agents/visibility.ts) next, with the chat's access level.
export async function requireTeamChatWrite(): Promise<{ ok: true; me: PortalContext } | { ok: false; error: string }> {
  const me = await portalAuth();
  if (!me) return { ok: false, error: "Please sign in again." };
  return { ok: true, me };
}
