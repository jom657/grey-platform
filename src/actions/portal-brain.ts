"use server";

// Agency portal Client Brain: agency staff read and edit their own clients' Brain, which their AI
// agents read later. The agency always comes from the portal session. Ownership is checked through
// tenantDb(agencyId) first (another agency's id and a missing one both give "Forbidden"). The
// stored credentials are never returned and never writable from here, and the stored sectionMeta /
// legacy / updatedAt always win over the input, so an agency user can't forge "updated by" history.
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { agencyUserName, portalAuth } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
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
  FILL_MAX_CLIENTS,
  FILL_MESSAGES,
  FILL_OVER_LIMIT,
  FILL_UNUSABLE,
  draftBrainFromFacts,
  fillBrainsFromWebsite,
  type BrainDraft,
} from "@/lib/clients/brain-fill";

const FORBIDDEN = "Forbidden";
const SIGN_IN = "Please sign in again.";

async function readerAgencyId(): Promise<string> {
  const me = await portalAuth();
  if (!me) throw new Error(SIGN_IN);
  return me.agencyId;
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
// editor shows the draft for review. Spends the agency's sidecar run, so it needs the write guard.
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
  try {
    return { draft: await draftBrainFromFacts({ businessName: row.businessName, website: row.website, serviceArea: row.serviceArea }) };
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
  const res = await fillBrainsFromWebsite(mine, await actorName(gate.me.userId), db);
  try {
    revalidatePath("/portal");
  } catch {
    // Outside a request scope.
  }
  return { filled: res.filled, skipped: [...skipped, ...res.skipped] };
}
