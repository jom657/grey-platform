"use server";

// Agency portal task actions: the per-client task board and the cross-client task list. The
// agency always comes from the portal session, never from an argument. Reads use portalAuth() (a
// team MEMBER may read); every write calls requirePortalWrite() first (a team MEMBER is read-only).
// Both check the agency's tool:tasks switch. These actions never email, message or notify anyone.
import { revalidatePath } from "next/cache";
import type { Priority } from "@prisma/client";
import { portalAuth } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { AgencyTaskNotFound, type AgencyTaskRow } from "@/lib/agency-tasks/board";
import { assertProjectTask, loadClientProject } from "@/lib/agency-tasks/project";
import { readAgencyTaskDetail, type AgencyTaskDetail } from "@/lib/agency-tasks/detail";
import { scrubName, scrubTitle } from "@/lib/agency-tasks/display";
import { sanitizeHouseName } from "@/lib/platform/report-text";
import { getAgencyBrand } from "@/lib/platform/agency-brand";
import {
  AgencyTaskInputError,
  addAgencyTaskComment,
  addAgencyTaskLink,
  createAgencyTask,
  deleteAgencyTask,
  deleteAgencyTaskComment,
  listAgencyTasks,
  moveAgencyTask,
  moveAgencyTaskToSubproject,
  removeAgencyTaskLink,
  updateAgencyTask,
  type AgencyTaskListRow,
} from "@/lib/agency-tasks/tasks";
import { commentAuthors, listAssignableStaff, peopleForTasks, setAgencyTaskAssignees, type Person } from "@/lib/agency-tasks/people";
import { setHidden } from "@/lib/reports/work-items";

type Fail = { ok: false; error: string };
type Assignees = Record<string, (Person & { fromAgency: boolean })[]>;

const SIGN_IN = "Please sign in again.";
const TASKS_OFF = "Tasks aren't turned on for your agency.";
const GENERIC = "Something went wrong.";
const PRIORITIES = new Set(["LOW", "MEDIUM", "HIGH", "URGENT"]);

// A refusal the caller should see as-is (sign-in, read-only, feature off).
class Refusal extends Error {}

async function readerAgencyId(): Promise<{ agencyId: string; userId: string | null }> {
  const me = await portalAuth();
  if (!me) throw new Refusal(SIGN_IN);
  if (!(await agencyHasTasks(me.agencyId))) throw new Refusal(TASKS_OFF);
  return { agencyId: me.agencyId, userId: me.canWrite ? me.userId : null };
}

async function writerAgencyId(): Promise<{ agencyId: string; userId: string }> {
  const gate = await requirePortalWrite();
  if (!gate.ok) throw new Refusal(gate.error);
  if (!(await agencyHasTasks(gate.me.agencyId))) throw new Refusal(TASKS_OFF);
  return { agencyId: gate.me.agencyId, userId: gate.me.userId };
}

async function act<T extends object>(fn: () => Promise<T>): Promise<T | Fail> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Refusal || e instanceof AgencyTaskInputError) return { ok: false, error: e.message };
    if (e instanceof AgencyTaskNotFound) return { ok: false, error: "Not found" };
    return { ok: false, error: GENERIC };
  }
}

function refresh(clientAccountId?: string | null) {
  if (clientAccountId) {
    revalidatePath(`/portal/clients/${clientAccountId}`);
    revalidatePath(`/portal/projects/${clientAccountId}`);
  }
  revalidatePath("/portal/tasks");
}

function parseDue(v: unknown): Date | null {
  if (v === null) return null;
  const d = v instanceof Date ? v : typeof v === "string" && v ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v) : null;
  if (!d || Number.isNaN(d.getTime())) throw new AgencyTaskInputError("That due date isn't valid");
  return d;
}

export async function listPortalTasks(filters: {
  clientAccountId?: string;
  subprojectId?: string;
  assigneeId?: string;
  due?: "overdue" | "week" | "none";
  includeDone?: boolean;
}): Promise<
  | {
      ok: true;
      tasks: AgencyTaskListRow[];
      people: Assignees;
      staff: Person[];
      clients: { id: string; name: string }[];
      /** The chosen client's sub-projects (scrubbed); empty with no client or no project yet. */
      subprojects: { id: string; name: string }[];
      /** The client filter that was applied (a stale or foreign client is dropped). */
      clientAccountId: string | null;
      /** The sub-project filter that was applied (unknown ids are dropped). */
      subprojectId: string | null;
    }
  | Fail
> {
  return act(async () => {
    const { agencyId } = await readerAgencyId();
    const f = filters ?? {};
    let clientAccountId = typeof f.clientAccountId === "string" && f.clientAccountId ? f.clientAccountId : undefined;
    const brand = await getAgencyBrand(agencyId);
    // A stale or foreign ?client= (not one of this agency's clients) is treated as no client filter.
    const project = clientAccountId
      ? await loadClientProject(agencyId, clientAccountId).catch((e) => {
          if (e instanceof AgencyTaskNotFound) return null;
          throw e;
        })
      : null;
    if (!project) clientAccountId = undefined;
    const subprojects = project
      ? project.subprojects.filter((s) => s.id !== "virtual").map((s) => ({ id: s.id, name: sanitizeHouseName(s.name, brand.name) }))
      : [];
    const subprojectId = typeof f.subprojectId === "string" && subprojects.some((s) => s.id === f.subprojectId) ? f.subprojectId : undefined;
    const clean = {
      clientAccountId,
      subprojectId,
      assigneeId: typeof f.assigneeId === "string" && f.assigneeId ? f.assigneeId : undefined,
      due: f.due === "overdue" || f.due === "week" || f.due === "none" ? f.due : undefined,
      includeDone: f.includeDone === true,
    };
    const tasks = await listAgencyTasks(agencyId, clean);
    const [people, staff, clientRows] = await Promise.all([
      peopleForTasks(agencyId, tasks.map((t) => t.id)),
      listAssignableStaff(agencyId),
      tenantDb(agencyId).clientAccount.findMany({ where: { status: "ACTIVE" }, orderBy: { businessName: "asc" }, select: { id: true, businessName: true } }),
    ]);
    const shown = tasks.map((t) => ({
      ...scrubTitle(t, brand.name),
      subprojectName: sanitizeHouseName(t.subprojectName, brand.name),
      columnName: sanitizeHouseName(t.columnName, brand.name),
    }));
    return { ok: true as const, tasks: shown, people, staff, clients: clientRows.map((c) => ({ id: c.id, name: c.businessName })), subprojects, clientAccountId: clientAccountId ?? null, subprojectId: subprojectId ?? null };
  });
}

export async function getPortalTask(taskId: string): Promise<
  | {
      ok: true;
      task: AgencyTaskRow & { clientAccountId: string };
      comments: { id: string; body: string; createdAt: Date; author: Person; mine: boolean }[];
      links: { id: string; url: string; title: string | null }[];
      assignees: (Person & { fromAgency: boolean })[];
      staff: Person[];
      subproject: AgencyTaskDetail["subproject"];
      siblings: AgencyTaskDetail["siblings"];
      extras: AgencyTaskDetail["extras"];
    }
  | Fail
> {
  return act(async () => {
    const { agencyId, userId } = await readerAgencyId();
    const detail = await readAgencyTaskDetail(agencyId, taskId);
    const [authors, people, staff, brand] = await Promise.all([
      commentAuthors(agencyId, detail.comments.map((c) => c.id)),
      peopleForTasks(agencyId, [taskId]),
      listAssignableStaff(agencyId),
      getAgencyBrand(agencyId),
    ]);
    return {
      ok: true as const,
      // Title, description and link titles are scrubbed for display; comments stay as written.
      task: {
        ...scrubTitle(detail.task, brand.name),
        description: detail.task.description ? sanitizeHouseName(detail.task.description, brand.name) : detail.task.description,
      },
      comments: detail.comments.map((c) => ({
        id: c.id,
        body: c.body,
        createdAt: c.createdAt,
        author: authors[c.id] ?? { id: c.authorId, name: null, image: null },
        mine: userId !== null && c.authorId === userId,
      })),
      links: detail.links.map((l) => ({ ...l, title: l.title ? sanitizeHouseName(l.title, brand.name) : l.title })),
      assignees: people[taskId] ?? [],
      staff,
      subproject: scrubName(detail.subproject, brand.name),
      siblings: detail.siblings.map((s) => scrubName(s, brand.name)),
      extras: detail.extras,
    };
  });
}

export async function createPortalTask(clientId: string, columnRef: string, title: string): Promise<{ ok: true; id: string } | Fail> {
  return act(async () => {
    const { agencyId, userId } = await writerAgencyId();
    const row = await createAgencyTask(agencyId, clientId, columnRef, { title }, userId);
    refresh(clientId);
    return { ok: true as const, id: row.id };
  });
}

export async function updatePortalTask(
  taskId: string,
  patch: { title?: string; description?: string | null; priority?: Priority; dueDate?: Date | string | null },
): Promise<{ ok: true } | Fail> {
  return act(async () => {
    const { agencyId, userId } = await writerAgencyId();
    const p = patch ?? {};
    const clean: { title?: string; description?: string | null; priority?: Priority; dueDate?: Date | null } = {};
    if (p.title !== undefined) clean.title = p.title;
    if (p.description !== undefined) clean.description = p.description === null ? null : String(p.description);
    if (p.priority !== undefined) {
      if (!PRIORITIES.has(p.priority)) throw new AgencyTaskInputError("That priority isn't valid");
      clean.priority = p.priority;
    }
    if (p.dueDate !== undefined) clean.dueDate = parseDue(p.dueDate);
    const place = await assertProjectTask(agencyId, taskId);
    await updateAgencyTask(agencyId, taskId, clean, userId);
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}

export async function movePortalTask(taskId: string, columnId: string, position: number): Promise<{ ok: true } | Fail> {
  return act(async () => {
    const { agencyId, userId } = await writerAgencyId();
    const place = await assertProjectTask(agencyId, taskId);
    const index = Number.isFinite(position) ? Math.max(0, Math.floor(position)) : 0;
    await moveAgencyTask(agencyId, taskId, columnId, index, userId);
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}

export async function movePortalTaskToSubproject(taskId: string, subprojectId: string): Promise<{ ok: true } | Fail> {
  return act(async () => {
    const { agencyId, userId } = await writerAgencyId();
    const place = await assertProjectTask(agencyId, taskId);
    await moveAgencyTaskToSubproject(agencyId, taskId, subprojectId, userId);
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}

export async function deletePortalTask(taskId: string): Promise<{ ok: true } | Fail> {
  return act(async () => {
    const { agencyId, userId } = await writerAgencyId();
    const place = await assertProjectTask(agencyId, taskId);
    await deleteAgencyTask(agencyId, taskId, userId);
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}

export async function setPortalTaskAssignees(taskId: string, userIds: string[]): Promise<{ ok: true } | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const place = await assertProjectTask(agencyId, taskId);
    const ids = Array.isArray(userIds) ? userIds.filter((x): x is string => typeof x === "string" && !!x) : [];
    await setAgencyTaskAssignees(agencyId, taskId, ids);
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}

export async function addPortalTaskComment(taskId: string, body: string): Promise<{ ok: true; id: string } | Fail> {
  return act(async () => {
    const { agencyId, userId } = await writerAgencyId();
    const place = await assertProjectTask(agencyId, taskId);
    const row = await addAgencyTaskComment(agencyId, taskId, body, userId);
    refresh(place.clientAccountId);
    return { ok: true as const, id: row.id };
  });
}

export async function deletePortalTaskComment(commentId: string): Promise<{ ok: true } | Fail> {
  return act(async () => {
    const { agencyId, userId } = await writerAgencyId();
    const { clientAccountId } = await deleteAgencyTaskComment(agencyId, commentId, userId);
    refresh(clientAccountId);
    return { ok: true as const };
  });
}

export async function addPortalTaskLink(taskId: string, url: string, title: string | null): Promise<{ ok: true; id: string } | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const place = await assertProjectTask(agencyId, taskId);
    const row = await addAgencyTaskLink(agencyId, taskId, url, title ?? null);
    refresh(place.clientAccountId);
    return { ok: true as const, id: row.id };
  });
}

export async function removePortalTaskLink(linkId: string): Promise<{ ok: true } | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const { clientAccountId } = await removeAgencyTaskLink(agencyId, linkId);
    refresh(clientAccountId);
    return { ok: true as const };
  });
}

export async function setPortalTaskOnReport(taskId: string, onReport: boolean): Promise<{ ok: true } | Fail> {
  return act(async () => {
    const { agencyId, userId } = await writerAgencyId();
    const place = await assertProjectTask(agencyId, taskId);
    await setHidden(agencyId, place.clientAccountId, "TASK", taskId, !onReport, userId);
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}
