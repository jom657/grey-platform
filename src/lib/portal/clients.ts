import { tenantDb } from "@/lib/tenant/db";

export interface PortalClientRow {
  id: string;
  businessName: string;
  status: string;
  projectId: string | null;
  onboardingPct: number | null;
}

/** The agency's own clients, A–Z. Reads only through tenantDb. */
export async function listPortalClients(agencyId: string): Promise<PortalClientRow[]> {
  const rows = await tenantDb(agencyId).clientAccount.findMany({
    select: {
      id: true,
      businessName: true,
      status: true,
      project: { select: { id: true, onboarding: { select: { progressPct: true } } } },
    },
    orderBy: { businessName: "asc" },
  });
  return rows.map((r) => ({
    id: r.id,
    businessName: r.businessName,
    status: String(r.status),
    projectId: r.project?.id ?? null,
    onboardingPct: r.project?.onboarding?.progressPct ?? null,
  }));
}

/**
 * The client's Drive folder link (read-only, shared view-only by link): the
 * project's folder, else the client's Drive link when it is a Drive folder.
 * Only ever built from a row tenantDb returned, so it is the agency's own.
 */
export function portalDriveUrl(projectFolderId: string | null | undefined, clientDrive: string | null | undefined): string | null {
  const id = projectFolderId?.trim() || (isDriveLink(clientDrive) ? (/\/folders\/([a-zA-Z0-9_-]+)/.exec(clientDrive!)?.[1] ?? null) : null);
  return id && /^[a-zA-Z0-9_-]+$/.test(id) ? `https://drive.google.com/drive/folders/${id}` : null;
}

function isDriveLink(v: string | null | undefined): boolean {
  return !!v && /^https:\/\/drive\.google\.com\//i.test(v.trim());
}

/** One of the agency's clients, or null (also for another agency's id). */
export async function getPortalClient(
  agencyId: string,
  clientId: string
): Promise<{ id: string; businessName: string; status: string; projectId: string | null; driveUrl: string | null; createdAt: Date; reportDay: number | null; website: string | null; contactEmail: string | null; ccEmails: string[] } | null> {
  const r = await tenantDb(agencyId).clientAccount.findFirst({
    where: { id: clientId },
    select: {
      id: true,
      createdAt: true,
      reportDay: true,
      website: true,
      contactEmail: true,
      ccEmails: true,
      businessName: true,
      status: true,
      clientDrive: true,
      project: { select: { id: true, googleDriveFolderId: true } },
    },
  });
  if (!r) return null;
  return {
    id: r.id,
    businessName: r.businessName,
    status: String(r.status),
    projectId: r.project?.id ?? null,
    driveUrl: portalDriveUrl(r.project?.googleDriveFolderId, r.clientDrive),
    createdAt: r.createdAt,
    reportDay: r.reportDay ?? null,
    website: r.website ?? null,
    contactEmail: r.contactEmail ?? null,
    ccEmails: r.ccEmails ?? [],
  };
}
