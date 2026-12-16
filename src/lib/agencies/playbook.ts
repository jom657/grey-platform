import prisma from "@/lib/prisma";
import {
  agencyPlaybookSchema,
  PLAYBOOK_SECTION_MAX,
  PLAYBOOK_SECTIONS,
  renderPlaybook,
  type AgencyPlaybook,
  type PlaybookSection,
} from "./playbook-render";

export { agencyPlaybookSchema, PLAYBOOK_SECTIONS, renderPlaybook };
export type { AgencyPlaybook, PlaybookSection };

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
    about: parsed.about,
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

export type EditPlaybookResult =
  | { ok: true; updatedAt: string; length: number }
  | { ok: false; reason: "too_long"; length: number }
  | { ok: false; reason: "conflict" | "not_found" };

/**
 * Change one playbook section and leave the others as stored. The write only lands if the agency row
 * is unchanged since it was read (a portal save in between loses nothing): on a lost race it re-reads
 * once and tries again, then gives up with `conflict`. A stored playbook that no longer fits the
 * schema is never overwritten.
 */
export async function editPlaybookSection(
  agencyId: string,
  section: PlaybookSection,
  mode: "replace" | "append",
  content: string,
  by: string,
): Promise<EditPlaybookResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await prisma.agency.findUnique({ where: { id: agencyId }, select: { agentPlaybook: true, updatedAt: true } });
    if (!row) return { ok: false, reason: "not_found" };
    let current: AgencyPlaybook = {};
    if (row.agentPlaybook) {
      const parsed = agencyPlaybookSchema.safeParse(row.agentPlaybook);
      if (!parsed.success) return { ok: false, reason: "conflict" };
      current = parsed.data;
    }
    const existing = (current[section] ?? "").trim();
    const nextText = mode === "append" && existing ? `${existing}\n\n${content}` : content;
    if (nextText.length > PLAYBOOK_SECTION_MAX) return { ok: false, reason: "too_long", length: nextText.length };
    const updatedAt = new Date().toISOString();
    const next: AgencyPlaybook = { ...current, [section]: nextText, updatedAt, updatedBy: by };
    const res = await prisma.agency.updateMany({ where: { id: agencyId, updatedAt: row.updatedAt }, data: { agentPlaybook: next } });
    if (res.count > 0) return { ok: true, updatedAt, length: nextText.length };
  }
  return { ok: false, reason: "conflict" };
}
