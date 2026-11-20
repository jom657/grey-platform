"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { upsertClientAccountForProject } from "@/lib/clients/upsert";
import { applyBrandHint } from "@/lib/clients/brand-hint";
import { CREDENTIAL_SECTIONS, redactCredential, redactSectionData, redactSectionDataString, type CredRow } from "@/lib/vault/redact";
import { vaultCredentialRows, vaultSingleCredential, VaultSaveError } from "@/lib/vault/rows";
import { VaultBridgeError } from "@/lib/vault/bridge";
import { isVaultConfigured } from "@/lib/vault/config";
import { recordVaultAudit } from "@/lib/vault/audit";
import type {
  ProjectOverview,
  OverviewCredential,
  OverviewChecklistItem,
  OverviewLink,
  OverviewFile,
} from "@prisma/client";

export type FullOverview = ProjectOverview & {
  credentials: (Omit<OverviewCredential, "password"> & { passwordSet: boolean })[];
  checklist: OverviewChecklistItem[];
  links: OverviewLink[];
  files: (OverviewFile & { uploadedBy: { name: string | null; email: string } })[];
};

type ActionResult = { success: boolean; error?: string };
type RedactedCredential = Omit<OverviewCredential, "password"> & { passwordSet: boolean };

const vaultErrorMessage = (e: unknown) =>
  e instanceof VaultSaveError || e instanceof VaultBridgeError ? e.message : null;

// ---------------------------------------------------------------------------
// Access helpers
// ---------------------------------------------------------------------------

async function getSessionUser() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

async function ensureProjectAccess(projectId: string, userId: string) {
  const [project, user] = await Promise.all([
    prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        ownerId: true,
        clientAccountId: true,
        clientUsers: { where: { id: userId }, select: { id: true } },
      },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
  ]);

  if (!project) throw new Error("Project not found");

  // Team roles (ADMIN/MANAGER/MEMBER) can reach any project. CLIENT users
  // only the projects they're explicitly linked to.
  const isClient = user?.role === "CLIENT";
  const isLinkedClient = project.clientUsers.length > 0;

  if (isClient && !isLinkedClient) throw new Error("Forbidden");

  return { ...project, role: user?.role ?? "MEMBER" };
}

async function ensureOrCreateOverview(projectId: string) {
  const existing = await prisma.projectOverview.findUnique({
    where: { projectId },
  });
  if (existing) return existing;
  return prisma.projectOverview.create({ data: { projectId } });
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

export async function getProjectOverview(projectId: string): Promise<FullOverview | null> {
  try {
    const userId = await getSessionUser();
    await ensureProjectAccess(projectId, userId);

    // Upsert so the overview row always exists after first access
    await prisma.projectOverview.upsert({
      where: { projectId },
      create: { projectId },
      update: {},
    });

    const overview = await prisma.projectOverview.findUnique({
      where: { projectId },
      include: {
        credentials: { orderBy: [{ section: "asc" }, { position: "asc" }] },
        checklist: { orderBy: { position: "asc" } },
        links: { orderBy: { position: "asc" } },
        files: {
          orderBy: { createdAt: "asc" },
          include: { uploadedBy: { select: { name: true, email: true } } },
        },
      },
    });

    if (!overview) return null;
    // Passwords never reach the browser — the Credentials table reveals them on
    // demand via revealRowPassword (audited, rate-limited).
    return {
      ...overview,
      sectionData: redactSectionDataString(overview.sectionData),
      credentials: overview.credentials.map(redactCredential),
    } as FullOverview;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Update text fields
// ---------------------------------------------------------------------------

export async function updateOverviewFields(
  projectId: string,
  data: {
    brandColors?: string;
    brandFonts?: string;
    brandNotes?: string;
    onboardingNotes?: string;
    notes?: string;
  }
): Promise<ActionResult> {
  try {
    const userId = await getSessionUser();
    await ensureProjectAccess(projectId, userId);

    await prisma.projectOverview.upsert({
      where: { projectId },
      create: { projectId, ...data },
      update: { ...data },
    });

    revalidatePath(`/projects/${projectId}`);
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to update" };
  }
}

// ---------------------------------------------------------------------------
// Credentials
// ---------------------------------------------------------------------------

export async function addCredential(
  overviewId: string,
  data: {
    section: string;
    label: string;
    url?: string;
    username?: string;
    password?: string;
    notes?: string;
  }
): Promise<ActionResult & { credential?: RedactedCredential }> {
  try {
    const userId = await getSessionUser();
    const overview = await prisma.projectOverview.findUnique({
      where: { id: overviewId },
      select: { projectId: true },
    });
    if (!overview) return { success: false, error: "Overview not found" };
    const project = await ensureProjectAccess(overview.projectId, userId);

    const max = await prisma.overviewCredential.aggregate({
      where: { overviewId },
      _max: { position: true },
    });
    const position = (max._max.position ?? -1) + 1;

    // Passwords go to the client's Vaultwarden collection, never this table.
    let vaultItemId: string | null = null;
    if (data.password && isVaultConfigured()) {
      vaultItemId = await vaultSingleCredential({
        projectId: overview.projectId,
        clientAccountId: project.clientAccountId,
        name: data.label,
        url: data.url,
        username: data.username,
        password: data.password,
        actor: { userId, role: project.role, source: "ui" },
      });
    }

    const credential = await prisma.overviewCredential.create({
      data: { overviewId, position, ...data, ...(vaultItemId ? { password: null, vaultItemId } : {}) },
    });

    revalidatePath(`/projects/${overview.projectId}`);
    return { success: true, credential: redactCredential(credential) };
  } catch (e) {
    return { success: false, error: vaultErrorMessage(e) ?? (e instanceof Error ? e.message : "Failed to add") };
  }
}

export async function updateCredential(
  credentialId: string,
  data: Partial<{
    section: string;
    label: string;
    url: string;
    username: string;
    password: string;
    notes: string;
  }>
): Promise<ActionResult> {
  try {
    const userId = await getSessionUser();
    const cred = await prisma.overviewCredential.findUnique({
      where: { id: credentialId },
      include: { overview: { select: { projectId: true } } },
    });
    if (!cred) return { success: false, error: "Not found" };
    const project = await ensureProjectAccess(cred.overview.projectId, userId);

    const patch: Record<string, unknown> = { ...data };
    if (data.password && isVaultConfigured()) {
      patch.vaultItemId = await vaultSingleCredential({
        projectId: cred.overview.projectId,
        clientAccountId: project.clientAccountId,
        name: data.label ?? cred.label,
        url: data.url ?? cred.url,
        username: data.username ?? cred.username,
        password: data.password,
        vaultItemId: cred.vaultItemId,
        actor: { userId, role: project.role, source: "ui" },
      });
      patch.password = null;
    } else if (cred.vaultItemId) {
      delete patch.password; // an empty password field keeps the vaulted one
    }
    await prisma.overviewCredential.update({ where: { id: credentialId }, data: patch });

    revalidatePath(`/projects/${cred.overview.projectId}`);
    return { success: true };
  } catch (e) {
    return { success: false, error: vaultErrorMessage(e) ?? (e instanceof Error ? e.message : "Failed to update") };
  }
}

export async function deleteCredential(credentialId: string): Promise<ActionResult> {
  try {
    const userId = await getSessionUser();
    const cred = await prisma.overviewCredential.findUnique({
      where: { id: credentialId },
      include: { overview: { select: { projectId: true } } },
    });
    if (!cred) return { success: false, error: "Not found" };
    const project = await ensureProjectAccess(cred.overview.projectId, userId);

    // The vault item stays in Vaultwarden; we only drop MagnetOS's link to it.
    if (cred.vaultItemId) {
      await recordVaultAudit({
        action: "UNLINK", vaultItemId: cred.vaultItemId, projectId: cred.overview.projectId,
        rowId: credentialId, userId, role: project.role, source: "ui",
      });
    }
    await prisma.overviewCredential.delete({ where: { id: credentialId } });

    revalidatePath(`/projects/${cred.overview.projectId}`);
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to delete" };
  }
}

// ---------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------

export async function addChecklistItem(
  overviewId: string,
  title: string
): Promise<ActionResult & { item?: OverviewChecklistItem }> {
  try {
    const userId = await getSessionUser();
    const overview = await prisma.projectOverview.findUnique({
      where: { id: overviewId },
      select: { projectId: true },
    });
    if (!overview) return { success: false, error: "Overview not found" };
    await ensureProjectAccess(overview.projectId, userId);

    const max = await prisma.overviewChecklistItem.aggregate({
      where: { overviewId },
      _max: { position: true },
    });
    const position = (max._max.position ?? -1) + 1;

    const item = await prisma.overviewChecklistItem.create({
      data: { overviewId, title, position },
    });

    revalidatePath(`/projects/${overview.projectId}`);
    return { success: true, item };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to add" };
  }
}

export async function toggleChecklistItem(
  itemId: string,
  completed: boolean
): Promise<ActionResult> {
  try {
    const userId = await getSessionUser();
    const item = await prisma.overviewChecklistItem.findUnique({
      where: { id: itemId },
      include: { overview: { select: { projectId: true } } },
    });
    if (!item) return { success: false, error: "Not found" };
    await ensureProjectAccess(item.overview.projectId, userId);

    await prisma.overviewChecklistItem.update({
      where: { id: itemId },
      data: { completed },
    });

    revalidatePath(`/projects/${item.overview.projectId}`);
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to update" };
  }
}

export async function deleteChecklistItem(itemId: string): Promise<ActionResult> {
  try {
    const userId = await getSessionUser();
    const item = await prisma.overviewChecklistItem.findUnique({
      where: { id: itemId },
      include: { overview: { select: { projectId: true } } },
    });
    if (!item) return { success: false, error: "Not found" };
    await ensureProjectAccess(item.overview.projectId, userId);

    await prisma.overviewChecklistItem.delete({ where: { id: itemId } });

    revalidatePath(`/projects/${item.overview.projectId}`);
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to delete" };
  }
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export async function addLink(
  overviewId: string,
  url: string,
  title?: string
): Promise<ActionResult & { link?: OverviewLink }> {
  try {
    const userId = await getSessionUser();
    const overview = await prisma.projectOverview.findUnique({
      where: { id: overviewId },
      select: { projectId: true },
    });
    if (!overview) return { success: false, error: "Overview not found" };
    await ensureProjectAccess(overview.projectId, userId);

    const max = await prisma.overviewLink.aggregate({
      where: { overviewId },
      _max: { position: true },
    });
    const position = (max._max.position ?? -1) + 1;

    const link = await prisma.overviewLink.create({
      data: { overviewId, url, title, position },
    });

    revalidatePath(`/projects/${overview.projectId}`);
    return { success: true, link };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to add" };
  }
}

export async function deleteLink(linkId: string): Promise<ActionResult> {
  try {
    const userId = await getSessionUser();
    const link = await prisma.overviewLink.findUnique({
      where: { id: linkId },
      include: { overview: { select: { projectId: true } } },
    });
    if (!link) return { success: false, error: "Not found" };
    await ensureProjectAccess(link.overview.projectId, userId);

    await prisma.overviewLink.delete({ where: { id: linkId } });

    revalidatePath(`/projects/${link.overview.projectId}`);
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to delete" };
  }
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export async function deleteOverviewFile(fileId: string): Promise<ActionResult> {
  try {
    const userId = await getSessionUser();
    const file = await prisma.overviewFile.findUnique({
      where: { id: fileId },
      include: { overview: { select: { projectId: true } } },
    });
    if (!file) return { success: false, error: "Not found" };
    await ensureProjectAccess(file.overview.projectId, userId);

    await prisma.overviewFile.delete({ where: { id: fileId } });

    revalidatePath(`/projects/${file.overview.projectId}`);
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to delete" };
  }
}

// ---------------------------------------------------------------------------
// Section data (Excel-sheet based)
// ---------------------------------------------------------------------------

export async function updateSectionData(
  projectId: string,
  sectionKey: string,
  data: unknown
): Promise<ActionResult & { rows?: CredRow[] }> {
  try {
    const userId = await getSessionUser();
    const project = await ensureProjectAccess(projectId, userId);

    const existing = await prisma.projectOverview.findUnique({
      where: { projectId },
      select: { sectionData: true },
    });

    const current = existing?.sectionData
      ? (JSON.parse(existing.sectionData) as Record<string, unknown>)
      : {};

    // Credential tables: passwords go to the client's Vaultwarden collection and
    // the stored row keeps only `vaultItemId` (see src/lib/vault/rows.ts).
    const isCredentials = CREDENTIAL_SECTIONS.has(sectionKey) && Array.isArray(data);
    if (isCredentials) {
      const prevRows = Array.isArray(current[sectionKey]) ? (current[sectionKey] as CredRow[]) : [];
      try {
        data = await vaultCredentialRows({
          projectId,
          clientAccountId: project.clientAccountId,
          sectionKey,
          incoming: data as CredRow[],
          existing: prevRows,
          actor: { userId, role: project.role, source: "ui" },
        });
      } catch (e) {
        const message = vaultErrorMessage(e);
        if (message) return { success: false, error: message };
        throw e;
      }
    }

    // Keep or clear the video editor's "auto-detected" brand hint (brand-hint.ts).
    if (sectionKey === "frontPage" && data && typeof data === "object" && !Array.isArray(data)) {
      data = applyBrandHint((current.frontPage as Record<string, unknown>) ?? {}, data as Record<string, unknown>);
    }

    const merged = { ...current, [sectionKey]: data };

    await prisma.projectOverview.upsert({
      where: { projectId },
      create: { projectId, sectionData: JSON.stringify(merged) },
      update: { sectionData: JSON.stringify(merged) },
    });

    // Client Details edits are the live source — mirror the identity/contact
    // fields into the central ClientAccount so the Clients page stays current.
    if (sectionKey === "frontPage") {
      try {
        await upsertClientAccountForProject(projectId);
      } catch (err) {
        console.error(
          "[clients] ClientAccount sync from overview failed:",
          (err as Error).message
        );
      }
    }

    revalidatePath(`/projects/${projectId}`);
    if (isCredentials) {
      return { success: true, rows: redactSectionData({ [sectionKey]: data })[sectionKey] as CredRow[] };
    }
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to update" };
  }
}

/** "Looks right" on Client Details: drop the auto-detected brand hint without other changes. */
export async function dismissBrandHint(projectId: string): Promise<ActionResult> {
  try {
    const userId = await getSessionUser();
    await ensureProjectAccess(projectId, userId);
    const row = await prisma.projectOverview.findUnique({ where: { projectId }, select: { sectionData: true } });
    if (!row?.sectionData) return { success: true };
    const all = JSON.parse(row.sectionData) as Record<string, unknown>;
    const front = { ...((all.frontPage as Record<string, unknown>) ?? {}) };
    if (!front.brandDetectedAt) return { success: true };
    delete front.brandDetectedAt;
    await prisma.projectOverview.update({ where: { projectId }, data: { sectionData: JSON.stringify({ ...all, frontPage: front }) } });
    revalidatePath(`/projects/${projectId}`);
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to update" };
  }
}

// Export helper for use by the upload API route
export { ensureOrCreateOverview };
