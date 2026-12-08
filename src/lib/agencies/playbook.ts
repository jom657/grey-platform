import prisma from "@/lib/prisma";
import { agencyPlaybookSchema, renderPlaybook, type AgencyPlaybook } from "./playbook-render";

export { agencyPlaybookSchema, renderPlaybook };
export type { AgencyPlaybook };

// Agency is a platform-only model: read/write it here, never through tenantDb.
export async function readAgencyPlaybook(agencyId: string): Promise<AgencyPlaybook | null> {
  const row = await prisma.agency.findUnique({ where: { id: agencyId }, select: { agentPlaybook: true } });
  if (!row?.agentPlaybook) return null;
  const parsed = agencyPlaybookSchema.safeParse(row.agentPlaybook);
  return parsed.success ? parsed.data : null;
}

export async function saveAgencyPlaybook(agencyId: string, input: unknown, by: string): Promise<AgencyPlaybook> {
  const parsed = agencyPlaybookSchema.parse(input);
  const next: AgencyPlaybook = {
    voice: parsed.voice,
    rules: parsed.rules,
    deliverableFormat: parsed.deliverableFormat,
    neverDo: parsed.neverDo,
    updatedAt: new Date().toISOString(),
    updatedBy: by,
  };
  await prisma.agency.update({ where: { id: agencyId }, data: { agentPlaybook: next } });
  return next;
}
