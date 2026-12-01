import prisma from "@/lib/prisma";
import { getProjectFormsData } from "@/lib/onboarding/forms";
import { buildClientContext } from "@/lib/clients/brain-context";
import { MuseError } from "./http";
import { isInternalComment, MUSE_NOTICE, parseJsonArray, stripCredentialSections } from "./serializers";
import { taskStatus, type MuseTaskStatus } from "./status";

// Read models for the Muse connector. Every query is scoped by the projectId
// that came from the key, and every response is built from an explicit field
// list (no spreading of Prisma rows), so new columns never leak by default.

const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");

type BoardColumns = Map<string, number>; // subprojectId → first column position

async function firstColumnPositions(projectId: string): Promise<BoardColumns> {
  const cols = await prisma.column.findMany({
    where: { projectId },
    select: { subprojectId: true, position: true },
  });
  const map: BoardColumns = new Map();
  for (const c of cols) {
    const cur = map.get(c.subprojectId);
    if (cur === undefined || c.position < cur) map.set(c.subprojectId, c.position);
  }
  return map;
}

export async function readMe(projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      status: true,
      clientAccount: {
        select: {
          businessName: true,
          website: true,
          contactName: true,
          contactEmail: true,
          phone: true,
          address: true,
          serviceArea: true,
          status: true,
          clientServices: { select: { code: true, packageKey: true } },
        },
      },
      onboarding: { select: { progressPct: true, completedAt: true } },
      subprojects: {
        orderBy: { position: "asc" },
        select: { id: true, name: true, _count: { select: { tasks: true } } },
      },
    },
  });
  if (!project) throw new MuseError(404, "not_found", "Client not found");
  const ca = project.clientAccount;
  return {
    notice: MUSE_NOTICE,
    client: ca
      ? {
          businessName: ca.businessName,
          website: ca.website,
          contactName: ca.contactName,
          contactEmail: ca.contactEmail,
          phone: ca.phone,
          address: ca.address,
          serviceArea: ca.serviceArea,
          status: ca.status,
        }
      : null,
    project: { id: project.id, name: project.name, status: project.status, url: `${appUrl()}/projects/${project.id}` },
    services: ca?.clientServices.map((s) => ({ code: s.code, package: s.packageKey })) ?? [],
    onboarding: project.onboarding
      ? { progressPct: project.onboarding.progressPct, completedAt: project.onboarding.completedAt }
      : null,
    boards: project.subprojects.map((b) => ({ id: b.id, name: b.name, taskCount: b._count.tasks })),
  };
}

export type ListTasksQuery = { status?: MuseTaskStatus; board?: string; limit: number; cursor?: string };

export function parseListTasksQuery(url: URL): ListTasksQuery {
  const status = url.searchParams.get("status");
  if (status && !["todo", "in_progress", "done"].includes(status)) {
    throw new MuseError(400, "bad_request", "status must be todo, in_progress or done");
  }
  const rawLimit = Number(url.searchParams.get("limit") ?? "100");
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 100;
  return {
    status: (status as MuseTaskStatus | null) ?? undefined,
    board: url.searchParams.get("board")?.slice(0, 50) || undefined,
    limit,
    cursor: url.searchParams.get("cursor")?.slice(0, 50) || undefined,
  };
}

export async function listTasks(projectId: string, q: ListTasksQuery) {
  const firsts = await firstColumnPositions(projectId);
  // Status is derived from the column, so filter after loading; boards are
  // small (tens to low hundreds of tasks per client).
  const rows = await prisma.task.findMany({
    where: { projectId, ...(q.board ? { subprojectId: q.board } : {}) },
    orderBy: [{ subproject: { position: "asc" } }, { column: { position: "asc" } }, { position: "asc" }, { id: "asc" }],
    select: {
      id: true,
      title: true,
      priority: true,
      dueDate: true,
      updatedAt: true,
      subprojectId: true,
      subproject: { select: { name: true } },
      column: { select: { name: true, position: true, isDone: true } },
      subtasks: { select: { completed: true } },
    },
  });

  const all = rows
    .map((t) => ({
      id: t.id,
      title: t.title,
      board: { id: t.subprojectId, name: t.subproject.name },
      column: t.column.name,
      status: taskStatus(t.column, firsts.get(t.subprojectId) ?? 0),
      priority: t.priority,
      dueDate: t.dueDate,
      updatedAt: t.updatedAt,
      subtasks: { total: t.subtasks.length, done: t.subtasks.filter((s) => s.completed).length },
    }))
    .filter((t) => !q.status || t.status === q.status);

  const start = q.cursor ? all.findIndex((t) => t.id === q.cursor) + 1 : 0;
  const page = all.slice(start, start + q.limit);
  const nextCursor = start + q.limit < all.length ? page[page.length - 1]?.id ?? null : null;
  return { notice: MUSE_NOTICE, total: all.length, tasks: page, nextCursor };
}

export async function getTask(projectId: string, taskId: string) {
  const t = await prisma.task.findFirst({
    where: { id: taskId, projectId },
    select: {
      id: true,
      title: true,
      description: true,
      priority: true,
      dueDate: true,
      createdAt: true,
      updatedAt: true,
      subprojectId: true,
      subproject: { select: { name: true } },
      column: { select: { name: true, position: true, isDone: true } },
      assignees: { select: { name: true } },
      subtasks: { orderBy: { position: "asc" }, select: { title: true, description: true, completed: true } },
      links: { orderBy: { position: "asc" }, select: { url: true, title: true } },
      attachments: {
        orderBy: { createdAt: "asc" },
        select: { originalName: true, mimeType: true, url: true, storageType: true, driveFileId: true, createdAt: true },
      },
      comments: {
        orderBy: { createdAt: "asc" },
        select: { content: true, createdAt: true, author: { select: { name: true, role: true } } },
      },
    },
  });
  if (!t) throw new MuseError(404, "not_found", "Task not found");
  const firsts = await firstColumnPositions(projectId);

  return {
    notice: MUSE_NOTICE,
    id: t.id,
    title: t.title,
    description: t.description,
    board: { id: t.subprojectId, name: t.subproject.name },
    column: t.column.name,
    status: taskStatus(t.column, firsts.get(t.subprojectId) ?? 0),
    priority: t.priority,
    dueDate: t.dueDate,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    assignees: t.assignees.map((a) => a.name).filter(Boolean),
    subtasks: t.subtasks,
    links: t.links,
    attachments: t.attachments.map((a) => ({
      name: a.originalName,
      mimeType: a.mimeType,
      url:
        a.storageType === "google_drive" && a.driveFileId
          ? `https://drive.google.com/file/d/${a.driveFileId}/view`
          : a.url.startsWith("http")
            ? a.url
            : `${appUrl()}${a.url}`,
      createdAt: a.createdAt,
    })),
    comments: t.comments
      .filter((c) => !isInternalComment(c.content))
      .map((c) => ({
        author: c.author.name ?? "Team",
        fromClient: c.author.role === "CLIENT",
        content: c.content,
        createdAt: c.createdAt,
      })),
  };
}

export async function readClientDetails(projectId: string) {
  const ov = await prisma.projectOverview.findUnique({
    where: { projectId },
    select: {
      brandColors: true,
      brandFonts: true,
      brandNotes: true,
      onboardingNotes: true,
      notes: true,
      sectionData: true,
      updatedAt: true,
      links: { orderBy: { position: "asc" }, select: { title: true, url: true } },
      checklist: { orderBy: { position: "asc" }, select: { title: true, completed: true } },
      files: { orderBy: { createdAt: "asc" }, select: { originalName: true, mimeType: true, url: true } },
      // credentials: deliberately never selected.
    },
  });
  if (!ov) return { notice: MUSE_NOTICE, details: null };
  return {
    notice: MUSE_NOTICE,
    details: {
      brandColors: parseJsonArray(ov.brandColors),
      brandFonts: ov.brandFonts,
      brandNotes: ov.brandNotes,
      onboardingNotes: ov.onboardingNotes,
      notes: ov.notes,
      sections: stripCredentialSections(ov.sectionData),
      links: ov.links,
      checklist: ov.checklist,
      files: ov.files.map((f) => ({
        name: f.originalName,
        mimeType: f.mimeType,
        url: f.url.startsWith("http") ? f.url : `${appUrl()}${f.url}`,
      })),
      updatedAt: ov.updatedAt,
    },
  };
}

export async function readForms(projectId: string) {
  const data = await getProjectFormsData(projectId);
  if (!data) throw new MuseError(404, "not_found", "Client not found");
  return { notice: MUSE_NOTICE, ...data };
}

export async function readKnowledge(projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      clientAccountId: true,
      clientAccount: {
        select: {
          agentClient: { select: { slogan: true, toneOfVoice: true, targetAudience: true, forbiddenTopics: true } },
        },
      },
    },
  });
  if (!project) throw new MuseError(404, "not_found", "Client not found");
  // buildClientContext never includes the Brain's dedicated Credentials field.
  const context = project.clientAccountId ? await buildClientContext(project.clientAccountId) : "";
  const voice = project.clientAccount?.agentClient ?? null;
  return {
    notice: MUSE_NOTICE,
    context,
    voice: voice
      ? {
          slogan: voice.slogan,
          toneOfVoice: voice.toneOfVoice,
          targetAudience: voice.targetAudience,
          forbiddenTopics: voice.forbiddenTopics,
        }
      : null,
  };
}
