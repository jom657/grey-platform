// The one gate in front of every portal write (server actions and route
// handlers). It refuses while a platform ADMIN is previewing an agency, so a
// preview can't change data or trigger email or messages. A test
// (src/actions/__tests__/portal-write-guard.test.ts) enumerates the portal's
// actions and routes and fails if one doesn't call it.
import { portalAuth, type PortalContext } from "@/lib/auth";

export const PREVIEW_READ_ONLY = "Preview is read-only";

type AgencyMember = Extract<PortalContext, { preview: false }>;

export async function requirePortalWrite(): Promise<{ ok: true; me: AgencyMember } | { ok: false; error: string }> {
  const me = await portalAuth();
  if (!me) return { ok: false, error: "Please sign in again." };
  if (me.preview) return { ok: false, error: PREVIEW_READ_ONLY };
  return { ok: true, me };
}
