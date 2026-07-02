"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { upsertClientAccountForProject } from "@/lib/clients/upsert";
import type {
  ProjectOverview,
  OverviewCredential,
  OverviewChecklistItem,
  OverviewLink,
  OverviewFile,
} from "@prisma/client";

export type FullOverview = ProjectOverview & {
  credentials: OverviewCredential[];
  checklist: OverviewChecklistItem[];
  links: OverviewLink[];
  files: (OverviewFile & { uploadedBy: { name: string | null; email: string } })[];
};

type ActionResult = { success: boolean; error?: string };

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

  return project;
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

    return overview as FullOverview | null;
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
): Promise<ActionResult & { credential?: OverviewCredential }> {
  try {
    const userId = await getSessionUser();
    const overview = await prisma.projectOverview.findUnique({
      where: { id: overviewId },
      select: { projectId: true },
    });
    if (!overview) return { success: false, error: "Overview not found" };
    await ensureProjectAccess(overview.projectId, userId);

    const max = await prisma.overviewCredential.aggregate({
      where: { overviewId },
      _max: { position: true },
    });
    const position = (max._max.position ?? -1) + 1;

    const credential = await prisma.overviewCredential.create({
      data: { overviewId, position, ...data },
    });

    revalidatePath(`/projects/${overview.projectId}`);
    return { success: true, credential };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to add" };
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
    await ensureProjectAccess(cred.overview.projectId, userId);

    await prisma.overviewCredential.update({ where: { id: credentialId }, data });

    revalidatePath(`/projects/${cred.overview.projectId}`);
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to update" };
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
    await ensureProjectAccess(cred.overview.projectId, userId);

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
): Promise<ActionResult> {
  try {
    const userId = await getSessionUser();
    await ensureProjectAccess(projectId, userId);

    const existing = await prisma.projectOverview.findUnique({
      where: { projectId },
      select: { sectionData: true },
    });

    const current = existing?.sectionData
      ? (JSON.parse(existing.sectionData) as Record<string, unknown>)
      : {};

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
    return { success: true };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to update" };
  }
}

// Export helper for use by the upload API route
export { ensureOrCreateOverview };
