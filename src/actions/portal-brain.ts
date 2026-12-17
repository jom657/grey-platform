"use server";

// Agency portal Client Brain: agency staff read and edit their own clients' Brain, which their AI
// agents read later. The agency always comes from the portal session. Ownership is checked through
// tenantDb(agencyId) first (another agency's id and a missing one both give "Forbidden"). The
// stored credentials are never returned and never writable from here, and the stored sectionMeta /
// legacy / updatedAt always win over the input, so an agency user can't forge "updated by" history.
import { revalidatePath } from "next/cache";
import type { AgentAccess, Prisma } from "@prisma/client";
import { agencyUserName, portalAuth } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import prisma from "@/lib/prisma";
import { agentAccessBlock } from "@/lib/agency-agents/features";
import { agentRunCapBlock, recordAgentRun } from "@/lib/agency-agents/usage";
import { accessFor } from "@/lib/agency-agents/visibility";
import { TEAM_FILL_SOURCE } from "@/lib/ai-usage/usage";
import {
  BrainConflictError,
  clearReviewFlags,
  clientBrainSchema,
  migrateAiContextToBrain,
  renderBrainToMarkdown,
  stampBrainChanges,
  type ClientBrain,
} from "@/lib/clients/brain";
import {
  FILL_CLIENT_NOT_FOUND,
  FILL_CORRUPT,
  FILL_MAX_CLIENTS,
  FILL_MESSAGES,
  FILL_NO_SIDECAR,
  FILL_NO_WEBSITE,
  FILL_OVER_LIMIT,
  FILL_UNUSABLE,
  draftBrainFromFacts,
  fillBrainsFromWebsite,
  withScheme,
  type BrainDraft,
} from "@/lib/clients/brain-fill";
import { sidecarConfigured } from "@/lib/agents/skills/sidecar-request";

// Skip reasons of a bulk fill whose client never reached the sidecar: those cost no run.
const FILL_NO_RUN = new Set<string>([FILL_CLIENT_NOT_FOUND, FILL_CORRUPT, FILL_NO_WEBSITE, FILL_NO_SIDECAR]);

const FORBIDDEN = "Forbidden";
const SIGN_IN = "Please sign in again.";

async function readerAgencyId(): Promise<string> {
  const me = await portalAuth();
  if (!me) throw new Error(SIGN_IN);
  return me.agencyId;
}

const AGENTS_OFF = "AI agents are off for this agency.";

// An agency's fills spend its agent runs: they need `tool:agents` (the house agency passes) and
// the monthly cap. Our team's need neither and are never counted, like its chats.
// Agency is platform-only, so this reads it with raw prisma.
async function fillBlock(agencyId: string, access: AgentAccess): Promise<string | null> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true, features: true } });
  if (!agency) return AGENTS_OFF;
  return agentAccessBlock(agency, access) ?? (access === "AGENCY" ? agentRunCapBlock(agencyId) : null);
}

async function loadOwned(
  agencyId: string,
  clientAccountId: string
): Promise<{ prev: ClientBrain; corrupt: boolean }> {
  if (typeof clientAccountId !== "string" || !clientAccountId) throw new Error(FORBIDDEN);
  const row = await tenantDb(agencyId).clientAccount.findFirst({
    where: { id: clientAccountId },
    select: { id: true, brain: true, aiContext: true },
  });
  if (!row) throw new Error(FORBIDDEN);
  // A stored brain that fails the schema is "corrupt": saving over it would drop what it holds
  // (credentials included), so the editor refuses until the team fixes it.
  if (row.brain !== null && row.brain !== undefined) {
    const stored = clientBrainSchema.safeParse(row.brain);
    if (stored.success) return { prev: stored.data, corrupt: false };
    return { prev: migrateAiContextToBrain(row.aiContext ?? null), corrupt: true };
  }
  return { prev: migrateAiContextToBrain(row.aiContext ?? null), corrupt: false };
}

async function actorName(userId: string): Promise<string> {
  try {
    return (await agencyUserName(userId)) || "Agency staff";
  } catch {
    return "Agency staff";
  }
}

export async function getPortalClientBrain(clientAccountId: string): Promise<{ brain: ClientBrain }> {
  const agencyId = await readerAgencyId();
  const { prev } = await loadOwned(agencyId, clientAccountId);
  const brain: ClientBrain = { ...prev };
  delete brain.credentials;
  delete brain.legacy;
  if (brain.sectionMeta) {
    // Team members are shown by email in the history; agencies only see "Platform team".
    brain.sectionMeta = Object.fromEntries(
      Object.entries(brain.sectionMeta).map(([k, m]) => [k, m.by.includes("@") ? { ...m, by: "Platform team" } : m])
    );
  }
  return { brain };
}

export async function updatePortalClientBrain(
  clientAccountId: string,
  brain: ClientBrain,
  expectedUpdatedAt: string | null
): Promise<{ ok: true } | { error: string }> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return { error: gate.error };
  const agencyId = gate.me.agencyId;
  const { prev, corrupt } = await loadOwned(agencyId, clientAccountId);
  if (corrupt) return { error: "This Brain needs a team fix before it can be edited." };

  const parsed = clientBrainSchema.safeParse(brain);
  if (!parsed.success) return { error: "Invalid Brain data." };

  // A stored updatedAt needs a matching expectedUpdatedAt; null or empty counts as stale.
  if (prev.updatedAt && (expectedUpdatedAt ?? "") !== prev.updatedAt) {
    return { error: new BrainConflictError().message };
  }

  // The agency can't set credentials, legacy, history or the version stamp: stored values win.
  const next: ClientBrain = { ...parsed.data, sectionMeta: prev.sectionMeta, updatedAt: prev.updatedAt };
  if (prev.credentials === undefined) delete next.credentials;
  else next.credentials = prev.credentials;
  if (prev.legacy === undefined) delete next.legacy;
  else next.legacy = prev.legacy;
  if (prev.sectionMeta === undefined) delete next.sectionMeta;
  if (prev.updatedAt === undefined) delete next.updatedAt;

  const stamped = clearReviewFlags(stampBrainChanges(prev, next, await actorName(gate.me.userId), new Date().toISOString()));
  await tenantDb(agencyId).clientAccount.update({
    where: { id: clientAccountId },
    data: {
      brain: stamped as unknown as Prisma.InputJsonValue,
      aiContext: renderBrainToMarkdown(stamped),
    },
  });
  try {
    revalidatePath("/portal/clients/" + clientAccountId);
  } catch {
    // Outside a request scope.
  }
  return { ok: true };
}

// Fill from website: Claude drafts the Brain from the client's site. Nothing is saved here; the
// editor shows the draft for review. Spends a sidecar run (the agency's own, unless our team
// fills), so it needs the write guard.
export async function draftPortalClientBrainFromWebsite(
  clientAccountId: string
): Promise<{ draft: BrainDraft } | { error: string }> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return { error: gate.error };
  if (typeof clientAccountId !== "string" || !clientAccountId) throw new Error(FORBIDDEN);
  const row = await tenantDb(gate.me.agencyId).clientAccount.findFirst({
    where: { id: clientAccountId },
    select: { id: true, businessName: true, website: true, serviceArea: true },
  });
  if (!row) throw new Error(FORBIDDEN);
  const access = accessFor(gate.me);
  const blocked = await fillBlock(gate.me.agencyId, access);
  if (blocked) return { error: blocked };
  // Checked before the run is counted: without a website or the sidecar nothing is sent.
  if (!withScheme(row.website)) return { error: FILL_NO_WEBSITE };
  if (!sidecarConfigured()) return { error: FILL_NO_SIDECAR };
  try {
    // The run counts when it is sent, whether or not the draft comes back usable.
    if (access === "AGENCY") await recordAgentRun(gate.me.agencyId, 0);
    const usage = { clientAccountId: row.id, agencyId: gate.me.agencyId, ...(access === "TEAM" ? { source: TEAM_FILL_SOURCE } : {}) };
    return { draft: await draftBrainFromFacts({ businessName: row.businessName, website: row.website, serviceArea: row.serviceArea }, usage) };
  } catch (e) {
    // Only our own messages reach the agency; a sidecar failure's text stays in the server.
    return { error: e instanceof Error && FILL_MESSAGES.has(e.message) ? e.message : FILL_UNUSABLE };
  }
}

// Bulk fill: the agency's own clients only. Ids are cut to 25 and filtered through tenantDb first;
// another agency's id is skipped as "Not your client" and never reaches the sidecar.
export async function fillPortalClientBrainsFromWebsite(
  ids: string[]
): Promise<{ filled: string[]; skipped: { id: string; reason: string }[] } | { error: string }> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return { error: gate.error };
  const agencyId = gate.me.agencyId;
  const list = Array.isArray(ids) ? ids.filter((i): i is string => typeof i === "string" && !!i) : [];
  const skipped: { id: string; reason: string }[] = list
    .slice(FILL_MAX_CLIENTS)
    .map((id) => ({ id, reason: FILL_OVER_LIMIT }));
  const db = tenantDb(agencyId);
  const owned = new Set(
    (
      await db.clientAccount.findMany({
        where: { id: { in: list.slice(0, FILL_MAX_CLIENTS) } },
        select: { id: true },
      })
    ).map((r: { id: string }) => r.id)
  );
  const mine: string[] = [];
  for (const id of list.slice(0, FILL_MAX_CLIENTS)) {
    if (owned.has(id)) mine.push(id);
    else skipped.push({ id, reason: "Not your client" });
  }
  // Refuse up front at the cap or without the feature, before any sidecar call.
  const access = accessFor(gate.me);
  const countsForAgency = access === "AGENCY";
  const blocked = await fillBlock(agencyId, access);
  if (blocked) return { error: blocked };
  const by = await actorName(gate.me.userId);
  const res: { filled: string[]; skipped: { id: string; reason: string }[] } = { filled: [], skipped: [] };
  // One client at a time: each one an agency sends to the sidecar counts as one run, and its batch
  // stops at the cap (the rest are skipped with the cap message) instead of overshooting it.
  for (let i = 0; i < mine.length; i++) {
    const stop = i === 0 || !countsForAgency ? null : await agentRunCapBlock(agencyId);
    if (stop) {
      for (const id of mine.slice(i)) res.skipped.push({ id, reason: stop });
      break;
    }
    const one = await fillBrainsFromWebsite([mine[i]], by, db, countsForAgency ? undefined : TEAM_FILL_SOURCE);
    res.filled.push(...one.filled);
    res.skipped.push(...one.skipped);
    // A client that never reached the sidecar (missing, a Brain needing a team fix, no website, or
    // no sidecar) costs no run.
    if (countsForAgency && !one.skipped.some((s) => FILL_NO_RUN.has(s.reason))) {
      await recordAgentRun(agencyId, 0);
    }
  }
  try {
    revalidatePath("/portal");
  } catch {
    // Outside a request scope.
  }
  return { filled: res.filled, skipped: [...skipped, ...res.skipped] };
}
