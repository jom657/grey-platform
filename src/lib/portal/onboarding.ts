import { tenantDb } from "@/lib/tenant/db";
import { getProjectFormsData, setProjectFormAnswers, type ProjectFormsView } from "@/lib/onboarding/forms";
import { swapAccessEmail } from "@/lib/platform/access-email";

// Portal onboarding. Ownership is always checked through tenantDb first; only
// then do the shared form helpers (the same ones the team's Forms tab and the
// MCP tools use) read or write the answers.

export class PortalNotFoundError extends Error {
  constructor(message = "Client not found") {
    super(message);
    this.name = "PortalNotFoundError";
  }
}

async function ownedProjectId(agencyId: string, clientId: string): Promise<string | null | undefined> {
  const client = await tenantDb(agencyId).clientAccount.findFirst({
    where: { id: clientId },
    select: { id: true, project: { select: { id: true } } },
  });
  if (!client) return undefined;
  return client.project?.id ?? null;
}

/** Agency clients grant access to the platform's account, never the house agency's. */
function withPlatformAccessEmail(view: ProjectFormsView): ProjectFormsView {
  return {
    ...view,
    groups: view.groups.map((g) => ({
      ...g,
      steps: g.steps.map((s) => ({ ...s, fields: s.fields.map(swapAccessEmail) })),
    })),
  };
}

/** The client's onboarding forms, or null for another agency's client or a client with no project yet. */
export async function getPortalOnboarding(agencyId: string, clientId: string): Promise<ProjectFormsView | null> {
  const projectId = await ownedProjectId(agencyId, clientId);
  if (!projectId) return null;
  const view = await getProjectFormsData(projectId);
  return view ? withPlatformAccessEmail(view) : null;
}

/** Save answers for one of the agency's clients. Throws PortalNotFoundError otherwise. */
export async function savePortalOnboarding(agencyId: string, clientId: string, values: Record<string, unknown>) {
  const projectId = await ownedProjectId(agencyId, clientId);
  if (!projectId) throw new PortalNotFoundError();
  return setProjectFormAnswers(projectId, values);
}
