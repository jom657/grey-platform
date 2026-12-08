// The agency's Access panel data (spec "The agency side"), shared by the team and portal actions.
// Callers authorize the agency's ownership of the client first. Reads go through tenantDb.
import { tenantDb } from "@/lib/tenant/db";
import { accessSummary, loadAccessItems, type AccessItemView } from "./items";
import { currentAccessLink, issueAccessLink } from "./links";
import { accessSteps } from "./steps";
import { checkAccess } from "./verify";

export type AccessPanelLink = { url: string; createdAt: string; lastOpenedAt: string | null };

export type AccessPanelItem = AccessItemView & { title: string; agencyHint: string | null };

export type AccessPanel = {
  link: AccessPanelLink | null;
  items: AccessPanelItem[];
  summary: { done: number; offered: number };
  contactEmail: string | null;
};

/** The open link, or a fresh one when `issueAs` (a user id) is given and there is none. */
export async function panelLink(agencyId: string, clientAccountId: string, issueAs: string | null): Promise<AccessPanelLink | null> {
  const current = await currentAccessLink(agencyId, clientAccountId);
  if (current) {
    return {
      url: current.url,
      createdAt: current.createdAt.toISOString(),
      lastOpenedAt: current.lastOpenedAt ? current.lastOpenedAt.toISOString() : null,
    };
  }
  if (!issueAs) return null;
  return newPanelLink(agencyId, clientAccountId, issueAs);
}

/** Revokes any open link and issues a new one. */
export async function newPanelLink(agencyId: string, clientAccountId: string, createdById: string): Promise<AccessPanelLink> {
  const link = await issueAccessLink(clientAccountId, agencyId, createdById);
  return { url: link.url, createdAt: new Date().toISOString(), lastOpenedAt: null };
}

/**
 * `issueAs`: the user a missing link is issued for (null = read-only caller, e.g. a team MEMBER in the portal:
 * no link is made). `refresh`: the agency's Refresh, a forced check of the open rows.
 */
export async function buildAccessPanel(
  agencyId: string,
  clientAccountId: string,
  opts: { issueAs: string | null; refresh?: boolean },
): Promise<AccessPanel> {
  const views = opts.refresh ? await checkAccess(clientAccountId, { force: true }) : await loadAccessItems(agencyId, clientAccountId);
  const link = await panelLink(agencyId, clientAccountId, opts.issueAs);
  const client = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: { contactEmail: true } });
  const items = views.map((v) => ({
    ...v,
    title: accessSteps(v.target).title,
    agencyHint: v.target.kind === "waiting" ? v.target.agencyReason : v.detail,
  }));
  return { link, items, summary: accessSummary(items), contactEmail: client?.contactEmail?.trim() || null };
}
