"use server";

// Agency portal project actions (shared client projects design): the client's one project, its
// sub-projects and their columns. The agency always comes from the portal session, never from an
// argument. Reads use portalAuth() (a team MEMBER may read); every write calls
// requirePortalWrite() first (a team MEMBER is read-only). Both check the agency's tool:tasks switch.
// Writes prove the id is in one of this agency's client projects (assertProject*), then run the
// shared structure helper (src/lib/projects/structure.ts) with tenantDb(agencyId). These actions
// only touch project structure: nobody is emailed, messaged or pinged.
import { revalidatePath } from "next/cache";
import { portalAuth } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { AgencyTaskNotFound, type AgencyBoard } from "@/lib/agency-tasks/board";
import {
  FIRST_SUBPROJECT_NAME,
  assertProjectColumn,
  assertProjectSubproject,
  ensureClientProject,
  loadClientProject,
  loadSubprojectBoard,
  loadSubprojectSummaries,
  type ClientProject,
} from "@/lib/agency-tasks/project";
import { listAssignableStaff, peopleForTasks, type Person } from "@/lib/agency-tasks/people";
import { scrubBoard, scrubName } from "@/lib/agency-tasks/display";
import { getAgencyBrand } from "@/lib/platform/agency-brand";
import type { SubprojectSummary } from "@/lib/projects/subproject-summary";
import {
  StructureError,
  cleanSubprojectName,
  createColumnIn,
  createSubprojectWithColumns,
  deleteColumnChecked,
  deleteSubprojectChecked,
  renameSubproject,
  reorderColumnsIn,
  reorderSubprojectsIn,
  setColumnDoneIn,
  setShowOnReport,
  updateColumnIn,
} from "@/lib/projects/structure";

type Fail = { ok: false; error: string };
type Ok = { ok: true };
type Assignees = Record<string, (Person & { fromAgency: boolean })[]>;

const SIGN_IN = "Please sign in again.";
const TASKS_OFF = "Tasks aren't turned on for your agency.";
const GENERIC = "Something went wrong.";
const BAD_COLOR = "That color isn't valid";
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

// A refusal the caller should see as-is (sign-in, read-only, feature off).
class Refusal extends Error {}

async function readerAgencyId(): Promise<{ agencyId: string }> {
  const me = await portalAuth();
  if (!me) throw new Refusal(SIGN_IN);
  if (!(await agencyHasTasks(me.agencyId))) throw new Refusal(TASKS_OFF);
  return { agencyId: me.agencyId };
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
    if (e instanceof Refusal || e instanceof StructureError) return { ok: false, error: e.message };
    if (e instanceof AgencyTaskNotFound) return { ok: false, error: "Not found" };
    return { ok: false, error: GENERIC };
  }
}

function refresh(clientAccountId: string) {
  revalidatePath(`/portal/projects/${clientAccountId}`);
  revalidatePath("/portal/tasks");
  // The client page's This month panel lists the client's tasks.
  revalidatePath(`/portal/clients/${clientAccountId}`);
}

function ids(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : [];
}

// ── Reads ────────────────────────────────────────────────────────────────

export async function listPortalProjects(): Promise<
  { ok: true; clients: { id: string; name: string; hasProject: boolean; subprojectCount: number }[] } | Fail
> {
  return act(async () => {
    const { agencyId } = await readerAgencyId();
    const db = tenantDb(agencyId);
    const clients = await db.clientAccount.findMany({ where: { status: "ACTIVE" }, orderBy: { businessName: "asc" }, select: { id: true, businessName: true } });
    const projects = clients.length
      ? await db.project.findMany({ where: { clientAccountId: { in: clients.map((c) => c.id) } }, select: { id: true, clientAccountId: true } })
      : [];
    const counts = projects.length
      ? await db.subproject.groupBy({ by: ["projectId"], where: { projectId: { in: projects.map((p) => p.id) } }, _count: { _all: true } })
      : [];
    const projectOf = new Map(projects.map((p) => [p.clientAccountId, p.id]));
    const countOf = new Map(counts.map((c) => [c.projectId, c._count._all]));
    const rows = clients.map((c) => {
      const projectId = projectOf.get(c.id);
      return { id: c.id, name: c.businessName, hasProject: !!projectId, subprojectCount: projectId ? (countOf.get(projectId) ?? 0) : 0 };
    });
    // Those with a project first, each group by name (the query already sorted by name).
    rows.sort((a, b) => Number(b.hasProject) - Number(a.hasProject));
    return { ok: true as const, clients: rows };
  });
}

/** The project's overview: every sub-project with its task figures (no board is loaded). */
export async function getPortalProjectOverview(
  clientId: string,
): Promise<{ ok: true; client: { id: string; name: string }; project: ClientProject; summaries: SubprojectSummary[] } | Fail> {
  return act(async () => {
    const { agencyId } = await readerAgencyId();
    const project = await loadClientProject(agencyId, clientId);
    const [client, summaries, brand] = await Promise.all([
      tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientId }, select: { id: true, businessName: true } }),
      loadSubprojectSummaries(agencyId, project),
      getAgencyBrand(agencyId),
    ]);
    if (!client) throw new AgencyTaskNotFound();
    return {
      ok: true as const,
      client: { id: client.id, name: client.businessName },
      project: { ...project, subprojects: project.subprojects.map((s) => scrubName(s, brand.name)) },
      summaries: summaries.map((s) => ({ ...scrubName(s, brand.name), columns: s.columns.map((c) => scrubName(c, brand.name)) })),
    };
  });
}

export async function getPortalProject(
  clientId: string,
  subprojectId?: string,
): Promise<
  | { ok: true; client: { id: string; name: string }; project: ClientProject; selected: string; board: AgencyBoard; people: Assignees; staff: Person[] }
  | Fail
> {
  return act(async () => {
    const { agencyId } = await readerAgencyId();
    const project = await loadClientProject(agencyId, clientId);
    const selected = project.subprojects.find((s) => s.id === subprojectId)?.id ?? project.subprojects[0].id;
    const [client, board, brand] = await Promise.all([
      tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientId }, select: { id: true, businessName: true } }),
      loadSubprojectBoard(agencyId, selected, clientId),
      getAgencyBrand(agencyId),
    ]);
    if (!client) throw new AgencyTaskNotFound();
    const taskIds = board.columns.flatMap((c) => c.tasks.map((t) => t.id));
    const [people, staff] = await Promise.all([peopleForTasks(agencyId, taskIds), listAssignableStaff(agencyId)]);
    return {
      ok: true as const,
      client: { id: client.id, name: client.businessName },
      project: { ...project, subprojects: project.subprojects.map((s) => scrubName(s, brand.name)) },
      selected,
      board: scrubBoard(board, brand.name),
      people,
      staff,
    };
  });
}

// ── Sub-projects ─────────────────────────────────────────────────────────

export async function createPortalSubproject(clientId: string, name: string): Promise<{ ok: true; id: string } | Fail> {
  return act(async () => {
    const { agencyId, userId } = await writerAgencyId();
    const clean = cleanSubprojectName(name);
    const before = await loadClientProject(agencyId, clientId);
    const hadNone = before.subprojects.every((s) => s.id === "virtual");
    // The first real sub-project is always "Agency tasks"; asking for that name then is the same one.
    const ensured = await ensureClientProject(agencyId, clientId, userId);
    let id = ensured.firstSubprojectId;
    if (!(hadNone && clean.toLowerCase() === FIRST_SUBPROJECT_NAME.toLowerCase())) {
      ({ id } = await createSubprojectWithColumns(tenantDb(agencyId), { projectId: ensured.projectId, name: clean, showOnReport: true }));
    }
    refresh(clientId);
    return { ok: true as const, id };
  });
}

export async function renamePortalSubproject(id: string, name: string): Promise<Ok | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const place = await assertProjectSubproject(agencyId, id);
    await renameSubproject(tenantDb(agencyId), id, name);
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}

export async function deletePortalSubproject(id: string): Promise<Ok | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const place = await assertProjectSubproject(agencyId, id);
    await deleteSubprojectChecked(tenantDb(agencyId), id, { allowSystem: false });
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}

export async function reorderPortalSubprojects(clientId: string, orderedIds: string[]): Promise<Ok | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const project = await loadClientProject(agencyId, clientId);
    if (!project.projectId) throw new AgencyTaskNotFound();
    await reorderSubprojectsIn(tenantDb(agencyId), project.projectId, ids(orderedIds));
    refresh(clientId);
    return { ok: true as const };
  });
}

export async function setPortalSubprojectOnReport(id: string, on: boolean): Promise<Ok | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const place = await assertProjectSubproject(agencyId, id);
    await setShowOnReport(tenantDb(agencyId), id, on === true);
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}

// ── Columns ──────────────────────────────────────────────────────────────

export async function createPortalColumn(subprojectId: string, name: string): Promise<{ ok: true; id: string } | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const place = await assertProjectSubproject(agencyId, subprojectId);
    const col = await createColumnIn(tenantDb(agencyId), subprojectId, name);
    refresh(place.clientAccountId);
    return { ok: true as const, id: col.id };
  });
}

export async function updatePortalColumn(id: string, patch: { name?: string; color?: string }): Promise<Ok | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const p = patch ?? {};
    const clean: { name?: string; color?: string } = {};
    if (p.name !== undefined) clean.name = String(p.name);
    if (p.color !== undefined) {
      if (typeof p.color !== "string" || !HEX_COLOR.test(p.color)) throw new StructureError(BAD_COLOR);
      clean.color = p.color;
    }
    const place = await assertProjectColumn(agencyId, id);
    await updateColumnIn(tenantDb(agencyId), id, clean);
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}

export async function deletePortalColumn(id: string): Promise<Ok | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const place = await assertProjectColumn(agencyId, id);
    await deleteColumnChecked(tenantDb(agencyId), id, { keepOneDone: true });
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}

export async function setPortalColumnDone(id: string, isDone: boolean): Promise<Ok | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const place = await assertProjectColumn(agencyId, id);
    await setColumnDoneIn(tenantDb(agencyId), id, isDone === true, { keepOneDone: true });
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}

export async function reorderPortalColumns(subprojectId: string, orderedIds: string[]): Promise<Ok | Fail> {
  return act(async () => {
    const { agencyId } = await writerAgencyId();
    const place = await assertProjectSubproject(agencyId, subprojectId);
    await reorderColumnsIn(tenantDb(agencyId), subprojectId, ids(orderedIds));
    refresh(place.clientAccountId);
    return { ok: true as const };
  });
}
