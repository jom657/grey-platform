import prisma from "@/lib/prisma";
import {
  agencyPlaybookSchema,
  PLAYBOOK_SECTION_MAX,
  PLAYBOOK_SECTIONS,
  renderPlaybook,
  type AgencyPlaybook,
  type PlaybookSection,
} from "./playbook-render";

export { agencyPlaybookSchema, PLAYBOOK_SECTION_MAX, PLAYBOOK_SECTIONS, renderPlaybook };
export type { AgencyPlaybook, PlaybookSection };

// Agency is a platform-only model: read/write it here, never through tenantDb.
export async function readAgencyPlaybook(agencyId: string): Promise<AgencyPlaybook | null> {
  const row = await prisma.agency.findUnique({ where: { id: agencyId }, select: { agentPlaybook: true } });
  if (!row?.agentPlaybook) return null;
  const parsed = agencyPlaybookSchema.safeParse(row.agentPlaybook);
  return parsed.success ? parsed.data : null;
}

export const PLAYBOOK_CHANGED = "The playbook changed while you had it open. Copy your text, reload the page and add it again.";

/** The stored playbook is not the one the caller loaded (the team or an agent saved in between). */
export class PlaybookChangedError extends Error {
  constructor() {
    super(PLAYBOOK_CHANGED);
  }
}

type Stored = { playbook: AgencyPlaybook; invalid: boolean; hasStored: boolean };
type Decision<R> = { write: AgencyPlaybook } | { refuse: R };

/**
 * The one guarded write behind every playbook change. Reads the row, lets `decide` build the next
 * playbook or refuse, and writes only if the agency row is unchanged since the read (updateMany on its
 * updatedAt). On a lost race it re-reads once and decides again, so an unrelated agency change does not
 * cause a refusal but a playbook change does; a second lost race is `conflict`.
 */
async function guardedPlaybookWrite<R>(
  agencyId: string,
  decide: (stored: Stored) => Decision<R>,
): Promise<{ ok: true; next: AgencyPlaybook } | { ok: false; refused: R } | { ok: false; reason: "conflict" | "not_found" }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await prisma.agency.findUnique({ where: { id: agencyId }, select: { agentPlaybook: true, updatedAt: true } });
    if (!row) return { ok: false, reason: "not_found" };
    const parsed = row.agentPlaybook ? agencyPlaybookSchema.safeParse(row.agentPlaybook) : null;
    const decision = decide({
      playbook: parsed?.success ? parsed.data : {},
      invalid: parsed !== null && !parsed.success,
      hasStored: row.agentPlaybook != null,
    });
    if ("refuse" in decision) return { ok: false, refused: decision.refuse };
    const res = await prisma.agency.updateMany({ where: { id: agencyId, updatedAt: row.updatedAt }, data: { agentPlaybook: decision.write } });
    if (res.count > 0) return { ok: true, next: decision.write };
  }
  return { ok: false, reason: "conflict" };
}

/**
 * Save the whole playbook from the card. `expectedUpdatedAt` is the playbook's own `updatedAt` as the
 * page loaded it (null when none was stored); `undefined` (an old open tab) counts as stale whenever a
 * playbook is stored. Throws PlaybookChangedError when the stored playbook moved on. Stored data that
 * fails the schema is replaced (the card is how a person repairs it).
 */
export async function saveAgencyPlaybook(
  agencyId: string,
  input: unknown,
  by: string,
  expectedUpdatedAt?: string | null,
): Promise<AgencyPlaybook> {
  const parsed = agencyPlaybookSchema.parse(input);
  const res = await guardedPlaybookWrite<true>(agencyId, (stored) => {
    if (stored.hasStored && !stored.invalid) {
      if (expectedUpdatedAt === undefined || (stored.playbook.updatedAt ?? null) !== expectedUpdatedAt) return { refuse: true };
    }
    return {
      write: {
        about: parsed.about,
        voice: parsed.voice,
        rules: parsed.rules,
        deliverableFormat: parsed.deliverableFormat,
        neverDo: parsed.neverDo,
        updatedAt: new Date().toISOString(),
        updatedBy: by,
      },
    };
  });
  if (res.ok) return res.next;
  throw new PlaybookChangedError();
}

/** What get_agency shows (and the edit accepts) as the playbook's updatedAt when none is stored or it has no stamp. */
export const PLAYBOOK_NO_STAMP = "none";

export type EditPlaybookResult =
  | { ok: true; updatedAt: string; length: number }
  | { ok: false; reason: "too_long"; length: number }
  | { ok: false; reason: "conflict" | "not_found" | "needs_read" };

/**
 * Change one playbook section and leave the others as stored. The write only lands if the agency row
 * is unchanged since it was read (a portal save in between loses nothing): on a lost race it re-reads
 * once and tries again, then gives up with `conflict`. A stored playbook that no longer fits the
 * schema is never overwritten.
 *
 * `expectedUpdatedAt` is the playbook's own `updatedAt` as the caller read it (PLAYBOOK_NO_STAMP when it
 * had none). It is compared inside the guarded step: a different stored value is a `conflict`. Replacing a
 * section that already has text without it is refused as `needs_read`; append and replacing an empty
 * section work without it.
 */
export async function editPlaybookSection(
  agencyId: string,
  section: PlaybookSection,
  mode: "replace" | "append",
  content: string,
  by: string,
  expectedUpdatedAt?: string,
): Promise<EditPlaybookResult> {
  const res = await guardedPlaybookWrite<EditPlaybookResult>(agencyId, (stored) => {
    if (stored.invalid) return { refuse: { ok: false, reason: "conflict" } };
    const existing = (stored.playbook[section] ?? "").trim();
    if (mode === "replace" && existing && expectedUpdatedAt === undefined) return { refuse: { ok: false, reason: "needs_read" } };
    if (expectedUpdatedAt !== undefined && (stored.playbook.updatedAt ?? PLAYBOOK_NO_STAMP) !== expectedUpdatedAt) {
      return { refuse: { ok: false, reason: "conflict" } };
    }
    const nextText = mode === "append" && existing ? `${existing}\n\n${content}` : content;
    if (nextText.length > PLAYBOOK_SECTION_MAX) return { refuse: { ok: false, reason: "too_long", length: nextText.length } };
    return { write: { ...stored.playbook, [section]: nextText, updatedAt: new Date().toISOString(), updatedBy: by } };
  });
  if (!res.ok) return "refused" in res ? res.refused : { ok: false, reason: res.reason };
  const text = res.next[section] ?? "";
  return { ok: true, updatedAt: res.next.updatedAt as string, length: text.length };
}
