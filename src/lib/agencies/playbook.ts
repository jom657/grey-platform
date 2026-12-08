import { z } from "zod";
import prisma from "@/lib/prisma";

const text = z.string().max(4000);

export const agencyPlaybookSchema = z.object({
  voice: text.optional(),
  rules: text.optional(),
  deliverableFormat: text.optional(),
  neverDo: text.optional(),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional(),
});

export type AgencyPlaybook = z.infer<typeof agencyPlaybookSchema>;

const SECTIONS: Array<[keyof AgencyPlaybook, string]> = [
  ["voice", "House voice"],
  ["rules", "Rules"],
  ["deliverableFormat", "Deliverable format"],
  ["neverDo", "Never do"],
];

/** Markdown block handed to every agent run; "" when nothing is filled. */
export function renderPlaybook(p: AgencyPlaybook | null): string {
  if (!p) return "";
  return SECTIONS.flatMap(([key, title]) => {
    const body = (p[key] ?? "").trim();
    return body ? [`### ${title}\n${body}`] : [];
  }).join("\n\n");
}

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
