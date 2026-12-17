import prisma from "@/lib/prisma";
import { loadIntakeCatalog } from "./catalog";
import type { Catalog } from "@/lib/onboarding/catalog";
import { createClientRecord } from "@/lib/clients/create";
import { portalClientCreateSchema } from "@/lib/clients/portal-schema";
import { SECTION_MAX_CHARS, updateClientAiContextSections } from "@/lib/clients/brain-api";
import type { BrainEdit } from "@/lib/clients/brain-api";
import { normalizeDomain, normalizeName } from "@/lib/agency-workspace/match";
import {
  CLIENT_FIELD_MAP,
  START_FORM_SECTION,
  orderedAnswerKeys,
  renderAnswer,
  splitApprovedAnswers,
  type ApprovedClientFields,
} from "./answers";

// Start-form submissions, always scoped to one agency (spec §4.5). IntakeSubmission
// is a platform-only model, so this file is the only way portal code reaches it:
// every query below carries agencyId in its where.

type Status = "PENDING" | "APPROVED" | "REJECTED";

export interface SubmissionRow {
  id: string;
  status: Status;
  businessName: string;
  contactName: string | null;
  contactEmail: string | null;
  createdAt: string;
  clientAccountId: string | null;
  rejectReason: string | null;
  answers: { label: string; value: string }[];
}

type DbRow = {
  id: string;
  status: string;
  businessName: string;
  contactName: string | null;
  contactEmail: string | null;
  createdAt: Date;
  clientAccountId: string | null;
  rejectReason: string | null;
  answers: unknown;
  questions: unknown;
};

function answersOf(row: { answers: unknown }): Record<string, unknown> {
  return row.answers && typeof row.answers === "object" && !Array.isArray(row.answers)
    ? (row.answers as Record<string, unknown>)
    : {};
}

/**
 * Labels and form order for a submission's answers: every catalog field (common
 * sections first, then the rest by position, so old long-form answers get their
 * labels too), then the row's custom question snapshot. Stored answers are jsonb,
 * which loses key order, so this order is what display and the Brain follow.
 */
function answerKeysFor(catalog: Catalog, questions: unknown): { labels: Record<string, string>; order: string[] } {
  const labels: Record<string, string> = {};
  const order: string[] = [];
  const add = (key: string, label: string) => {
    if (labels[key]) return;
    labels[key] = label;
    order.push(key);
  };
  const common = new Set(catalog.commonSectionKeys);
  const rest = Object.keys(catalog.sectionsByKey)
    .filter((k) => !common.has(k))
    .sort((a, b) => (catalog.sectionsByKey[a].position ?? 0) - (catalog.sectionsByKey[b].position ?? 0) || (a < b ? -1 : 1));
  for (const key of [...catalog.commonSectionKeys, ...rest]) {
    for (const f of catalog.sectionsByKey[key]?.fields ?? []) add(f.key, f.label);
  }
  if (Array.isArray(questions)) {
    for (const q of questions) {
      if (q && typeof q.id === "string" && typeof q.label === "string") add(q.id, q.label);
    }
  }
  return { labels, order };
}

function toRow(row: DbRow, catalog: Catalog): SubmissionRow {
  const { labels, order } = answerKeysFor(catalog, row.questions);
  const stored = answersOf(row);
  const answers = orderedAnswerKeys(stored, order)
    .map((key) => ({ label: labels[key] || key, value: renderAnswer(stored[key]) }))
    .filter((a) => a.value);
  return {
    id: row.id,
    status: row.status as Status,
    businessName: row.businessName,
    contactName: row.contactName,
    contactEmail: row.contactEmail,
    createdAt: row.createdAt.toISOString(),
    clientAccountId: row.clientAccountId,
    rejectReason: row.rejectReason,
    answers,
  };
}

/** The duplicate rule, exported because the team agent connection's create_client reuses it. */
export async function findDuplicateClient(
  agencyId: string,
  c: { website?: string | null; businessName: string }
): Promise<{ clientAccountId: string; name: string } | null> {
  const domain = normalizeDomain(c.website);
  const name = normalizeName(c.businessName);
  if (!domain && !name) return null;
  // Every status, so a cancelled client is still flagged. Never other agencies.
  const clients = await prisma.clientAccount.findMany({
    where: { agencyId },
    select: { id: true, businessName: true, website: true },
  });
  const hit = domain
    ? clients.find((x) => normalizeDomain(x.website) === domain)
    : clients.find((x) => normalizeName(x.businessName) === name);
  return hit ? { clientAccountId: hit.id, name: hit.businessName } : null;
}

const LIST_CAP = 200;
const RECENTLY_REVIEWED = 10;

/**
 * With no status: every PENDING row, oldest first (cap 200), then the 10 most
 * recently reviewed, so an old pending request never drops out of the queue.
 * With a status: only that status (cap 200). Every query carries agencyId.
 */
export async function listSubmissions(agencyId: string, status?: Status): Promise<SubmissionRow[]> {
  const pendingFirst = { createdAt: "asc" } as const;
  const newestReview = { reviewedAt: { sort: "desc", nulls: "last" } } as const;
  const queries = status
    ? [
        prisma.intakeSubmission.findMany({
          where: { agencyId, status },
          orderBy: status === "PENDING" ? pendingFirst : newestReview,
          take: LIST_CAP,
        }),
      ]
    : [
        prisma.intakeSubmission.findMany({ where: { agencyId, status: "PENDING" }, orderBy: pendingFirst, take: LIST_CAP }),
        prisma.intakeSubmission.findMany({
          where: { agencyId, status: { in: ["APPROVED", "REJECTED"] } },
          orderBy: newestReview,
          take: RECENTLY_REVIEWED,
        }),
      ];
  const [lists, catalog] = await Promise.all([Promise.all(queries), loadIntakeCatalog()]);
  return lists.flat().map((r) => toRow(r, catalog));
}

export async function getSubmission(agencyId: string, id: string): Promise<SubmissionRow | null> {
  const row = await prisma.intakeSubmission.findFirst({ where: { id, agencyId } });
  return row ? toRow(row, await loadIntakeCatalog()) : null;
}

export type ApproveResult =
  | { ok: true; clientAccountId: string }
  | { ok: false; error: "not_found" | "already_reviewed" }
  | { ok: false; duplicate: { clientAccountId: string; name: string } };

/** Brain-safe text: cut to the per-section limit, ending with "…" when cut. */
function fitSection(text: string): string {
  return text.length > SECTION_MAX_CHARS ? `${text.slice(0, SECTION_MAX_CHARS - 1)}…` : text;
}

/**
 * Validates the mapped client fields. An optional field that fails is left out
 * and its raw answer goes to the Brain lines instead, so the answer isn't lost.
 */
function clientInput(client: ApprovedClientFields, labels: Record<string, string>, lines: string[]) {
  const input: Record<string, unknown> = { ...client, businessName: client.businessName.slice(0, 255) };
  const answerKeyOf = Object.fromEntries(Object.entries(CLIENT_FIELD_MAP).map(([k, v]) => [v, k]));
  for (;;) {
    const parsed = portalClientCreateSchema.safeParse(input);
    if (parsed.success) return parsed.data;
    const bad = new Set(parsed.error.issues.map((i) => String(i.path[0])));
    const optional = [...bad].filter((f) => f !== "businessName" && f in input);
    if (optional.length === 0) throw parsed.error;
    for (const f of optional) {
      const key = answerKeyOf[f] ?? f;
      lines.push(`${labels[key] || key}: ${String(input[f])}`);
      delete input[f];
    }
  }
}

export async function approveSubmission(
  agencyId: string,
  id: string,
  actor: { userId: string; name: string },
  opts: { force?: boolean } = {}
): Promise<ApproveResult> {
  const row = await prisma.intakeSubmission.findFirst({ where: { id, agencyId } });
  if (!row) return { ok: false, error: "not_found" };
  if (row.status !== "PENDING") return { ok: false, error: "already_reviewed" };

  const { labels, order } = answerKeysFor(await loadIntakeCatalog(), row.questions);
  const { client, snapshot, lines } = splitApprovedAnswers(answersOf(row), labels, order);
  // Old long-form rows may lack the basic keys; the row's own columns fill in.
  if (!client.businessName) client.businessName = row.businessName;
  if (!client.contactName && row.contactName) client.contactName = row.contactName;
  if (!client.contactEmail && row.contactEmail) client.contactEmail = row.contactEmail;

  if (!opts.force) {
    const duplicate = await findDuplicateClient(agencyId, { website: client.website, businessName: client.businessName });
    if (duplicate) return { ok: false, duplicate };
  }

  const claimed = await prisma.intakeSubmission.updateMany({
    where: { id, agencyId, status: "PENDING" },
    data: { status: "APPROVED", reviewedById: actor.userId, reviewedAt: new Date() },
  });
  if (claimed.count === 0) return { ok: false, error: "already_reviewed" };

  let clientAccountId: string;
  try {
    const parsed = clientInput(client, labels, lines);
    const created = await createClientRecord({ ...parsed, agencyId }, { syncMagnet: false });
    clientAccountId = created.id;
  } catch (e) {
    try {
      await prisma.intakeSubmission.updateMany({
        where: { id, agencyId },
        data: { status: "PENDING", reviewedById: null, reviewedAt: null },
      });
    } catch (revertErr) {
      console.error("[intake] submission not put back to pending", id, revertErr);
    }
    throw e;
  }

  // The client exists now: a failure to link it on the row is logged, not reported as a failed approval.
  try {
    await prisma.intakeSubmission.updateMany({ where: { id, agencyId }, data: { clientAccountId } });
  } catch (err) {
    console.error("[intake] client id not stored on submission", id, clientAccountId, err);
  }

  const edits: BrainEdit[] = [];
  if (snapshot) edits.push({ section: "businessSnapshot", mode: "append", content: fitSection(snapshot) });
  if (lines.length > 0) edits.push({ section: START_FORM_SECTION, mode: "replace", content: fitSection(lines.join("\n")) });
  if (edits.length > 0) {
    try {
      await updateClientAiContextSections(clientAccountId, edits, { by: actor.name, source: "intake" });
    } catch (err) {
      console.error("[intake] Brain not written for client", clientAccountId, err);
    }
  }
  return { ok: true, clientAccountId };
}

export async function rejectSubmission(
  agencyId: string,
  id: string,
  actor: { userId: string },
  reason: string
): Promise<{ ok: true } | { ok: false; error: "not_found" | "already_reviewed" }> {
  const row = await prisma.intakeSubmission.findFirst({ where: { id, agencyId }, select: { status: true } });
  if (!row) return { ok: false, error: "not_found" };
  if (row.status !== "PENDING") return { ok: false, error: "already_reviewed" };
  const done = await prisma.intakeSubmission.updateMany({
    where: { id, agencyId, status: "PENDING" },
    data: {
      status: "REJECTED",
      rejectReason: String(reason ?? "").trim().slice(0, 500) || null,
      reviewedById: actor.userId,
      reviewedAt: new Date(),
    },
  });
  return done.count === 0 ? { ok: false, error: "already_reviewed" } : { ok: true };
}
