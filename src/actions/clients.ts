"use server";

import { revalidatePath } from "next/cache";
import type {
  ClientAccount,
  Prisma,
  ServiceCode,
  BillingStatus,
} from "@prisma/client";
import prisma from "@/lib/prisma";
import { projectIdsOfClient, releasePortalUsersOnClientChange, snapshotProjectClients } from "@/lib/agencies/portal-access";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { auth } from "@/lib/auth";
import { clientAccountCreateSchema } from "@/lib/clients/schema";
import { syncClientAccountToMagnet } from "@/lib/clients/sync-magnet";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { queueClientDriveFolder } from "@/lib/agencies/drive-folders";
import { createClientRecord } from "@/lib/clients/create";
import { setMagnetGbpLogin } from "@/lib/magnet/clients-admin";
import { clientScopeWhere, getAgencyScope } from "@/lib/agencies/scope";
import { applyClientAccountPatch } from "@/lib/clients/update";
import { archiveClientAccount } from "@/lib/clients/archive";
import {
  clientBrainSchema,
  renderBrainToMarkdown,
  stampBrainChanges,
  BrainConflictError,
  migrateAiContextToBrain,
  emptyBrain,
  clearReviewFlags,
  type ClientBrain,
} from "@/lib/clients/brain";
import {
  buildOrganizePrompt,
  parseOrganizedBrain,
} from "@/lib/clients/brain-organize";
import { draftBrainFromWebsite, fillBrainsFromWebsite, type BrainDraft } from "@/lib/clients/brain-fill";
import { TEAM_FILL_SOURCE } from "@/lib/ai-usage/usage";
import { getAccountSnapshot } from "@/lib/stripe/snapshot";
import { deriveBillingStatus } from "@/lib/stripe/derive";
import type { LiveBillingDetail } from "@/lib/stripe/types";
import {
  coarseBillingStatus,
  type CoarseBillingStatus,
} from "@/lib/clients/coarse-billing";
import { LINK_CONFLICT_MARKER } from "@/lib/magnet/clients-admin-schema";
import {
  resolvePackageLabel,
  formatServicePrice,
  type Catalog,
} from "@/lib/onboarding/catalog";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { clientLinksOrEmpty } from "@/lib/clients/client-links";
import type { PlatformLinks } from "@/lib/analytics/types";

export type LinkedProject = { id: string; name: string } | null;

/** One purchased service on the linked project, ready for display. */
export type ServiceSummary = {
  code: ServiceCode;
  label: string;
  packageLabel: string | null;
  price: string;
  billingStatus: BillingStatus;
  lastPaidAt: string | null;
};

/** Overall billing state across a client's services (priority: paying wins). */
export type BillingRollup = "ACTIVE" | "PAID" | "PENDING" | "CANCELED" | null;

export type ClientAccountWithProject = ClientAccount & {
  agency: { id: string; name: string; kind: "HOUSE" | "WHITE_LABEL" };
  linkedProject: LinkedProject;
  servicePlans: ServiceSummary[];
  billing: BillingRollup;
  liveBilling: LiveBillingDetail | null;
  billingStatusCoarse: CoarseBillingStatus | null;
  /** Portal only: last month's report is a draft waiting to be published ("Report ready"). */
  reportReady?: boolean;
  /** Portal only: Projects is on, so the project page opens even before the project exists (made on the agency's first write). */
  projectOpenable?: boolean;
  /** Linked accounts from the client's active data sources (the Integrations column). */
  links?: PlatformLinks;
};

type ProjectServiceRow = {
  code: ServiceCode;
  packageKey: string | null;
  billingStatus: BillingStatus;
  lastPaidAt: Date | null;
};

function summarizeServices(catalog: Catalog, rows: ProjectServiceRow[]): ServiceSummary[] {
  const order = catalog.groups.map((g) => g.key);
  return [...rows]
    .sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code))
    .map((r) => ({
      code: r.code,
      label: catalog.groups.find((g) => g.key === (r.code as string))?.label ?? r.code,
      packageLabel: resolvePackageLabel(catalog, r.code, r.packageKey),
      price: formatServicePrice(catalog, r.code, r.packageKey),
      billingStatus: r.billingStatus,
      lastPaidAt: r.lastPaidAt ? r.lastPaidAt.toISOString() : null,
    }));
}

function rollupBilling(plans: ServiceSummary[]): BillingRollup {
  if (plans.length === 0) return null;
  if (plans.some((p) => p.billingStatus === "ACTIVE")) return "ACTIVE";
  if (plans.some((p) => p.billingStatus === "PAID")) return "PAID";
  if (plans.some((p) => p.billingStatus === "PENDING")) return "PENDING";
  return "CANCELED";
}

export type HubProjectOption = {
  id: string;
  name: string;
  clientAccountId: string | null;
  clientBusinessName: string | null;
};

type AccountRow = ClientAccount & {
  agency: { id: string; name: string; kind: "HOUSE" | "WHITE_LABEL" };
  project: { id: string; name: string } | null;
  clientServices: ProjectServiceRow[];
};

function withProject(
  catalog: Catalog,
  account: AccountRow,
  liveBilling: LiveBillingDetail | null = null,
  includeFigures = true
): ClientAccountWithProject {
  const { project, clientServices, ...rest } = account;
  const servicePlans = summarizeServices(catalog, clientServices);
  const billing = rollupBilling(servicePlans);
  return {
    ...rest,
    linkedProject: project ? { id: project.id, name: project.name } : null,
    servicePlans,
    billing,
    // Figures (MRR, invoice amounts, past-due $) only for admins.
    liveBilling: includeFigures ? liveBilling : null,
    // Coarse status string is safe for everyone.
    billingStatusCoarse: coarseBillingStatus(liveBilling?.status ?? null, billing),
  };
}

// Services are owned by the ClientAccount (root aggregate) — read them directly.
const ACCOUNT_INCLUDE = {
  agency: { select: { id: true, name: true, kind: true } },
  project: { select: { id: true, name: true } },
  clientServices: {
    select: {
      code: true,
      packageKey: true,
      billingStatus: true,
      lastPaidAt: true,
    },
  },
} as const;

export async function listClientAccounts(): Promise<ClientAccountWithProject[]> {
  const { role } = await requireAdminOrManager();
  const includeFigures = role === "ADMIN";
  const rows = await prisma.clientAccount.findMany({
    where: clientScopeWhere(await getAgencyScope()),
    include: ACCOUNT_INCLUDE,
    orderBy: { businessName: "asc" },
  });
  const [snapshot, catalog, links] = await Promise.all([
    getAccountSnapshot(),
    loadCatalog(),
    clientLinksOrEmpty(rows.map((r) => r.id), null),
  ]);
  const now = Date.now();
  return rows.map((row) => {
    const snap = row.stripeCustomerId ? snapshot.get(row.stripeCustomerId) : undefined;
    const live = snap ? deriveBillingStatus(snap, now) : null;
    return { ...withProject(catalog, row, live, includeFigures), links: links.get(row.id) };
  });
}

export async function getClientAccount(
  id: string
): Promise<ClientAccountWithProject | null> {
  const { role } = await requireAdminOrManager();
  const includeFigures = role === "ADMIN";
  const row = await prisma.clientAccount.findUnique({
    where: { id },
    include: ACCOUNT_INCLUDE,
  });
  if (!row) return null;
  const [snapshot, catalog, links] = await Promise.all([getAccountSnapshot(), loadCatalog(), clientLinksOrEmpty([id], null)]);
  const snap = row.stripeCustomerId ? snapshot.get(row.stripeCustomerId) : undefined;
  return {
    ...withProject(catalog, row, snap ? deriveBillingStatus(snap, Date.now()) : null, includeFigures),
    links: links.get(id),
  };
}

async function returnWithProject(id: string): Promise<ClientAccountWithProject> {
  const row = await prisma.clientAccount.findUnique({
    where: { id },
    include: ACCOUNT_INCLUDE,
  });
  if (!row) throw new Error(`ClientAccount ${id} not found`);
  const [catalog, links] = await Promise.all([loadCatalog(), clientLinksOrEmpty([id], null)]);
  return { ...withProject(catalog, row), links: links.get(id) };
}

export async function createClientAccount(
  input: unknown
): Promise<ClientAccountWithProject> {
  await requireAdminOrManager();
  const parsed = clientAccountCreateSchema.parse(input);
  const created = await createClientRecord(parsed);
  revalidatePath("/analytics/clients");
  revalidatePath("/analytics");
  return returnWithProject(created.id);
}

export async function updateClientAccount(
  id: string,
  patch: unknown
): Promise<ClientAccountWithProject> {
  await requireAdminOrManager();
  await applyClientAccountPatch(id, patch);
  revalidatePath("/analytics/clients");
  revalidatePath("/analytics");
  const result = await returnWithProject(id);
  if (result.linkedProject) revalidatePath(`/projects/${result.linkedProject.id}`);
  return result;
}

/** Move a client to another agency. Its logins and client-facing rules change with it. */
export async function setClientAgency(id: string, agencyId: string): Promise<ClientAccountWithProject> {
  const { role } = await requireAdminOrManager();
  if (role !== "ADMIN" && role !== "MANAGER") throw new Error("Forbidden");
  const updated = await prisma.clientAccount.update({ where: { id }, data: { agencyId } });
  queueClientDriveFolder(id);
  clearAgencyGoogleCache();
  // Back to Magnet: the loader reads this client with our login again.
  if (agencyId === HOUSE_AGENCY_ID && updated.magnetClientId != null) {
    await setMagnetGbpLogin(updated.magnetClientId, null).catch(() => {});
  }
  await syncClientAccountToMagnet(updated);
  revalidatePath("/analytics/clients");
  return returnWithProject(id);
}

/**
 * "Delete" a hub record: archives it and cancels its projects through the
 * normal archive path (no re-homing, no cascade delete; the project FK
 * restricts a hard delete). Analytics history in the warehouse is kept.
 */
export async function deleteClientAccount(id: string): Promise<void> {
  await requireAdminOrManager();
  await archiveClientAccount(id);
  revalidatePath("/analytics/clients");
  revalidatePath("/analytics");
  revalidatePath("/projects");
}

/** Clients not yet linked to a project — for the create-project client picker. */
export async function listUnlinkedClientAccounts(): Promise<
  { id: string; businessName: string; contactEmail: string | null }[]
> {
  await requireAdminOrManager();
  const rows = await prisma.clientAccount.findMany({
    where: { project: null, ...clientScopeWhere(await getAgencyScope()) },
    select: { id: true, businessName: true, contactEmail: true },
    orderBy: { businessName: "asc" },
  });
  return rows;
}

export async function listProjectsForClientPicker(): Promise<HubProjectOption[]> {
  await requireAdminOrManager();
  const projects = await prisma.project.findMany({
    select: {
      id: true,
      name: true,
      clientAccountId: true,
      clientAccount: { select: { businessName: true } },
    },
    orderBy: { name: "asc" },
  });
  return projects.map((p) => ({
    id: p.id,
    name: p.name,
    clientAccountId: p.clientAccountId,
    clientBusinessName: p.clientAccount?.businessName ?? null,
  }));
}

/**
 * Link a hub record to a project (1:1). Pivots on the ClientAccount.
 *
 * - projectId === null → unlink whichever project currently holds this account.
 * - projectId !== null → if the target project is already linked to a DIFFERENT
 *   account and opts.reassign !== true, throw an Error tagged with
 *   LINK_CONFLICT_MARKER so the UI can prompt. Otherwise clear any project
 *   currently holding this account, then link the target — keeping the legacy
 *   Project.magnetClientId in sync from the account.
 */
export async function setClientAccountProject(
  clientAccountId: string,
  projectId: string | null,
  opts: { reassign?: boolean } = {}
): Promise<void> {
  await requireAdminOrManager();

  // The previous client's portal users lose any project whose client changes
  // (E2 review): snapshot, client write and release in one transaction.
  if (projectId === null) {
    await prisma.$transaction(async (tx) => {
      const before = await snapshotProjectClients(await projectIdsOfClient(clientAccountId, tx), tx);
      await tx.project.updateMany({
        where: { clientAccountId },
        data: { clientAccountId: null, magnetClientId: null },
      });
      await releasePortalUsersOnClientChange(before, tx);
    });
    revalidatePath("/analytics/clients");
    revalidatePath("/analytics");
    return;
  }

  await prisma.$transaction(async (tx) => {
    const before = await snapshotProjectClients([...(await projectIdsOfClient(clientAccountId, tx)), projectId], tx);
    const account = await tx.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: { magnetClientId: true, agencyId: true },
    });
    if (!account) throw new Error(`ClientAccount ${clientAccountId} not found`);

    const target = await tx.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true, clientAccountId: true },
    });
    if (!target) throw new Error(`Project ${projectId} not found`);

    if (
      target.clientAccountId != null &&
      target.clientAccountId !== clientAccountId &&
      !opts.reassign
    ) {
      throw new Error(
        `${LINK_CONFLICT_MARKER}: Project "${target.name}" is already linked to another client`
      );
    }

    // Clear any other project holding this account.
    await tx.project.updateMany({
      where: { clientAccountId, NOT: { id: projectId } },
      data: { clientAccountId: null, magnetClientId: null },
    });

    await tx.project.update({
      where: { id: projectId },
      data: {
        clientAccountId,
        // The project takes its client's agency (composite FK).
        agencyId: account.agencyId,
        magnetClientId: account.magnetClientId,
      },
    });
    await releasePortalUsersOnClientChange(before, tx);
  });

  revalidatePath("/analytics/clients");
  revalidatePath("/analytics");
  revalidatePath(`/projects/${projectId}`);
}

// --- Per-client AI Context (hub-only, injected into Claude Code skill runs) ---

export async function getClientAiContext(
  id: string
): Promise<{ aiContext: string | null }> {
  await requireAdminOrManager();
  const row = await prisma.clientAccount.findUnique({
    where: { id },
    select: { aiContext: true },
  });
  return { aiContext: row?.aiContext ?? null };
}

export async function updateClientAiContext(
  id: string,
  aiContext: string
): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  if (aiContext.length > 32768) {
    return { error: "AI context is too long (max 32768 characters)." };
  }
  await prisma.clientAccount.update({ where: { id }, data: { aiContext } });
  revalidatePath("/analytics/clients");
  return { ok: true };
}

// --- AI distribution: take a freeform blob and sort it into Brain sections with one
// `claude -p` on the Claude Code sidecar (no API fallback). Returns an unsaved draft
// (sections + unsorted residual) for the user to review; nothing is persisted here. ---

export async function organizeBrainFromText(
  rawText: string
): Promise<{ brain: ClientBrain; unsorted: string } | { error: string }> {
  await requireAdminOrManager();
  const text = rawText.trim();
  if (!text) return { error: "Paste some context first." };

  const { system, user } = buildOrganizePrompt(text);

  try {
    const { runSidecarPrompt } = await import("@/lib/agents/skills/sidecar");
    const { randomUUID } = await import("node:crypto");
    const content = await runSidecarPrompt({
      runId: `organize-brain-${randomUUID()}`,
      skillName: "organize-brain",
      prompt: `${system}

${user}`,
    });
    if (!content.trim()) {
      return { error: "The AI returned an empty response. Try again." };
    }
    try {
      return parseOrganizedBrain(content, emptyBrain());
    } catch {
      return {
        error: `The AI didn't return usable sections. It replied: "${content.slice(0, 140)}…"`,
      };
    }
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Could not organize the text.";
    console.error("[organizeBrainFromText] error:", message);
    return { error: message };
  }
}

// --- Structured Client Brain (Tier 1). Supersedes the aiContext blob; keeps
// aiContext populated as a backcompat mirror for the sidecar until Phase 0.3. ---

export async function getClientBrain(
  id: string
): Promise<{ brain: ClientBrain; advancedSummary: { ragDocs: number; profile: string } }> {
  await requireAdminOrManager();
  const row = await prisma.clientAccount.findUnique({
    where: { id },
    select: { brain: true, aiContext: true },
  });
  const advancedSummary = { ragDocs: 0, profile: "Core (default)" };
  if (row?.brain) {
    const parsed = clientBrainSchema.safeParse(row.brain);
    if (parsed.success) return { brain: parsed.data, advancedSummary };
  }
  return { brain: migrateAiContextToBrain(row?.aiContext ?? null), advancedSummary };
}

export async function updateClientBrain(
  id: string,
  brain: ClientBrain,
  expectedUpdatedAt?: string | null
): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  const parsed = clientBrainSchema.safeParse(brain);
  if (!parsed.success) {
    return { error: "Invalid Brain data." };
  }
  const row = await prisma.clientAccount.findUnique({
    where: { id },
    select: { brain: true, aiContext: true },
  });
  let prev = migrateAiContextToBrain(row?.aiContext ?? null);
  if (row?.brain) {
    const stored = clientBrainSchema.safeParse(row.brain);
    if (stored.success) prev = stored.data;
  }
  if (
    expectedUpdatedAt !== undefined &&
    expectedUpdatedAt !== null &&
    (prev.updatedAt ?? "") !== expectedUpdatedAt
  ) {
    return { error: new BrainConflictError().message };
  }
  const session = await auth();
  const by = session?.user?.name || "Team";
  const stamped = clearReviewFlags(stampBrainChanges(prev, parsed.data, by, new Date().toISOString()));
  await prisma.clientAccount.update({
    where: { id },
    data: {
      brain: stamped as unknown as Prisma.InputJsonValue,
      aiContext: renderBrainToMarkdown(stamped),
    },
  });
  revalidatePath("/analytics/clients");
  return { ok: true };
}

// Fill from website (team): Claude drafts the Brain from the client's site; nothing is saved here.
export async function draftClientBrainFromWebsite(id: string): Promise<{ draft: BrainDraft } | { error: string }> {
  await requireAdminOrManager();
  try {
    return { draft: await draftBrainFromWebsite(id) };
  } catch (e) {
    return { error: e instanceof Error && e.message ? e.message : "Couldn't draft from the website. Fill it in by hand." };
  }
}

// Bulk fill (team): drafts the Brains of up to 25 clients from their websites, empty sections only, flagged for review.
export async function fillClientBrainsFromWebsite(
  ids: string[]
): Promise<{ filled: string[]; skipped: { id: string; reason: string }[] }> {
  await requireAdminOrManager();
  const list = Array.isArray(ids) ? ids.filter((i): i is string => typeof i === "string" && !!i) : [];
  const session = await auth();
  const by = session?.user?.name || "Team";
  const res = await fillBrainsFromWebsite(list, by, prisma, TEAM_FILL_SOURCE);
  revalidatePath("/analytics/clients");
  return res;
}
