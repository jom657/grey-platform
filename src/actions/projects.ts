"use server";

import { newClientAgencyError, newClientEmailError } from "@/lib/clients/new-client";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { ProjectKind } from "@prisma/client";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { queueEmail, queueEmailWithRoleCheck } from "@/lib/notifications/email-queue";
import { logActivity, ActivityTypes } from "@/lib/activity";
import {ClientAgencyConflictError,
  ensureClientAccount,
  addClientServices,
  parseServiceSelections,
} from "@/lib/onboarding/services";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { assignClientToProject } from "@/lib/onboarding/assign-client";
import { sendClientWelcomeEmail } from "@/lib/onboarding/client-invite-email";
import type { ServiceSelection } from "@/lib/onboarding/catalog";
import { syncClientAccountToMagnet } from "@/lib/clients/sync-magnet";
import { isProjectStatus, setProjectStatus } from "@/lib/projects/status";

export interface ProjectState {
  error?: string;
  success?: boolean;
  /** Set when a case-insensitive name match exists. Lets the modal render a
   *  "this project already exists — open it" CTA instead of a generic error. */
  duplicate?: { id: string; name: string };
}

/**
 * "Create project" from a client (the team's Clients list): a blank client project
 * named after the business, in the client's agency. One write path: it goes through
 * createProject (same checks: ADMIN or MANAGER, one project per client, the name
 * guard, portal invite only when the client has an email), then returns the new id.
 */
export async function createProjectForClient(
  clientAccountId: string,
): Promise<{ projectId: string } | { error: string }> {
  if (!(await canManageProjects())) return { error: "Only Admins and Managers can create projects" };
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, project: { select: { id: true } } },
  });
  if (!client) return { error: "Client not found" };
  if (client.project) return { projectId: client.project.id };
  const fd = new FormData();
  fd.set("name", client.businessName);
  fd.set("kind", "CLIENT");
  fd.set("clientAccountId", clientAccountId);
  const result = await createProject({}, fd);
  if (result.duplicate) {
    return { error: `A project called "${result.duplicate.name}" already exists. Rename it, or open it and link this client.` };
  }
  if (!result.success) return { error: result.error ?? "Failed to create project" };
  const made = await prisma.project.findUnique({ where: { clientAccountId }, select: { id: true } });
  if (!made) return { error: "Failed to create project" };
  return { projectId: made.id };
}

// Check if current user can manage projects (ADMIN or MANAGER)
export async function canManageProjects(): Promise<boolean> {
  const session = await auth();
  if (!session?.user) {
    return false;
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  return user?.role === "ADMIN" || user?.role === "MANAGER";
}

// Get all users for assignment (only ADMIN/MANAGER can call this)
export async function getAssignableUsers() {
  const session = await auth();
  if (!session?.user) {
    return [];
  }

  // Check if user has permission to assign users
  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    return [];
  }

  const users = await prisma.user.findMany({
    where: {
      isActive: true,
    },
    select: {
      id: true,
      name: true,
      email: true,
      image: true,
      role: true,
    },
    orderBy: [
      { role: "asc" },
      { name: "asc" },
    ],
  });

  return users;
}

const DEFAULT_COLUMNS = [
  { name: "To Do", position: 0, color: "#6366f1" },
  { name: "In Progress", position: 1, color: "#f59e0b" },
  { name: "Done", position: 2, color: "#22c55e", isDone: true },
];

export async function createProject(
  _prevState: ProjectState,
  formData: FormData
): Promise<ProjectState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  // Check if user has permission to create projects (ADMIN or MANAGER only)
  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    return { error: "Only Admins and Managers can create projects" };
  }

  const name = formData.get("name") as string;
  const description = formData.get("description") as string;
  const memberIds = formData.getAll("memberIds") as string[];
  const departmentIds = formData.getAll("departmentIds") as string[];
  const templateId = formData.get("templateId") as string | null;
  let clientAccountId =
    (formData.get("clientAccountId") as string | null)?.trim() || null;
  // Inline "create a new client" fields (used when no existing client is picked).
  const newClientName =
    (formData.get("newClientName") as string | null)?.trim() || "";
  const newClientEmail =
    (formData.get("newClientEmail") as string | null)?.trim() || "";
  const newClientAgencyId = (formData.get("newClientAgencyId") as string | null)?.trim() || "";
  // Services to attach to the client at creation (JSON array of {code, package}).
  const serviceSelectionsRaw =
    (formData.get("serviceSelections") as string | null) || "";
  // CLIENT when a client is attached, a new one is being created, or explicitly
  // requested; else INTERNAL team/personal project.
  const kindRaw = (formData.get("kind") as string | null)?.trim().toUpperCase();
  const kind: ProjectKind =
    kindRaw === "CLIENT" || clientAccountId || newClientName
      ? ProjectKind.CLIENT
      : ProjectKind.INTERNAL;

  if (!name || name.trim().length === 0) {
    return { error: "Project name is required" };
  }

  // The client contact we'll provision portal access for (create a passwordless
  // CLIENT user, link it to the project, and email the magic-link invite). Set
  // from either the new-client fields or the picked existing account below.
  let clientEmailForInvite: string | null = null;
  let clientNameForInvite: string | null = null;

  // Inline-create the client account when the team chose "new client" instead of
  // picking an existing one. Dedups on (email + business name) via ensureClientAccount.
  if (kind === ProjectKind.CLIENT && !clientAccountId && newClientName) {
    const agencyError = newClientAgencyError(newClientAgencyId);
    if (agencyError) return { error: agencyError };
    const newClientAgency = await prisma.agency.findUnique({
      where: { id: newClientAgencyId },
      select: { kind: true },
    });
    if (!newClientAgency) return { error: "Selected agency not found" };
    const emailError = newClientEmailError(newClientEmail, newClientAgency.kind);
    if (emailError) return { error: emailError };
    // Every agency's client gets portal access when it has an email (E2); the
    // welcome goes out in its agency's name once that agency's client email is on.
    if (newClientEmail?.trim()) {
      clientEmailForInvite = newClientEmail;
      clientNameForInvite = newClientName;
    }
    let ensured: Awaited<ReturnType<typeof ensureClientAccount>>;
    try {
      ensured = await ensureClientAccount({
        businessName: newClientName,
        contactEmail: newClientEmail || null,
        agencyId: newClientAgencyId,
      });
    } catch (err) {
      if (err instanceof ClientAgencyConflictError) return { error: err.message };
      throw err;
    }
    clientAccountId = ensured.id;
    if (ensured.created) {
      const acct = await prisma.clientAccount.findUnique({
        where: { id: ensured.id },
      });
      // Best-effort push to the magnet warehouse so analytics can resolve it.
      if (acct) await syncClientAccountToMagnet(acct).catch(() => {});
    }
  }

  if (kind === ProjectKind.CLIENT && !clientAccountId) {
    return { error: "Select or create a client for a client project" };
  }

  // Validate + normalize the services the team wants attached to the client.
  let serviceSelections: ServiceSelection[] = [];
  if (serviceSelectionsRaw) {
    try {
      serviceSelections = parseServiceSelections(await loadCatalog(), JSON.parse(serviceSelectionsRaw)).valid;
    } catch {
      serviceSelections = [];
    }
  }

  // The project's agency: its client's, or the house agency for the team's own
  // internal work (only the team creates projects here).
  let projectAgencyId: string = HOUSE_AGENCY_ID;
  if (clientAccountId) {
    const client = await prisma.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: {
        id: true,
        agencyId: true,
        contactEmail: true,
        contactName: true,
        project: { select: { id: true } },
        agency: { select: { kind: true } },
      },
    });
    if (!client) return { error: "Selected client not found" };
    if (client.project) {
      return { error: "That client already has a project linked" };
    }
    projectAgencyId = client.agencyId;
    // Provision portal access for an existing client too, when it has an email,
    // for every agency (E2: in the agency's name).
    clientEmailForInvite = client.contactEmail;
    clientNameForInvite = client.contactName;
  }

  // Case-insensitive duplicate guard. Prisma's `mode: "insensitive"` is the
  // canonical Postgres-friendly way to do `lower(a) = lower(b)` without a raw
  // query. Returns the existing project so the UI can deep-link the user to it
  // rather than creating a confusing second project with the same name.
  const trimmedName = name.trim();
  const existing = await prisma.project.findFirst({
    where: { name: { equals: trimmedName, mode: "insensitive" } },
    select: { id: true, name: true },
  });
  if (existing) {
    return {
      duplicate: { id: existing.id, name: existing.name },
    };
  }

  try {
    // Fetch users from selected departments
    let deptMemberIds: string[] = [];
    if (departmentIds.length > 0) {
      const deptUsers = await prisma.user.findMany({
        where: { departments: { some: { id: { in: departmentIds } } }, isActive: true },
        select: { id: true },
      });
      deptMemberIds = deptUsers.map((u) => u.id);
    }

    // Always include the owner as a member, plus manually selected + department members
    const allMemberIds = [
      ...new Set([session.user.id, ...memberIds, ...deptMemberIds]),
    ];

    // If a template is selected, fetch it to use its columns instead of defaults
    let templateData = null;
    if (templateId) {
      templateData = await prisma.projectTemplate.findUnique({
        where: { id: templateId },
        include: {
          columns: { orderBy: { position: "asc" } },
          tasks: {
            orderBy: { position: "asc" },
            include: {
              assignees: { select: { id: true } },
              departments: {
                select: {
                  id: true,
                  users: { where: { isActive: true }, select: { id: true } },
                },
              },
              subtasks: {
                orderBy: { position: "asc" },
                include: { links: { orderBy: { position: "asc" } } },
              },
            },
          },
        },
      });
    }

    // Determine which columns to create (template or defaults)
    const columnsToCreate = templateData
      ? templateData.columns.map((col) => ({
          name: col.name,
          position: col.position,
          color: col.color,
          isDone: col.isDone,
        }))
      : DEFAULT_COLUMNS;

    // Step 1: Create project without columns
    const project = await prisma.project.create({
      data: {
        name: name.trim(),
        description: description?.trim() || null,
        ownerId: session.user.id,
        kind,
        agencyId: projectAgencyId,
        ...(clientAccountId && { clientAccountId }),
        members: {
          connect: allMemberIds.map((id) => ({ id })),
        },
        ...(departmentIds.length > 0 && {
          departments: {
            connect: departmentIds.map((id) => ({ id })),
          },
        }),
      },
    });

    // Attach the chosen services to the client (services are client-owned).
    // Idempotent — skips any that already exist on the client.
    if (clientAccountId && serviceSelections.length > 0) {
      await addClientServices(clientAccountId, serviceSelections);
    }

    // Provision the client's portal access: find-or-create their passwordless
    // CLIENT user, link it to this project's clientUsers, and email the magic-link
    // welcome. Best-effort — a failure here never fails project creation.
    if (kind === ProjectKind.CLIENT && clientEmailForInvite) {
      try {
        const assigned = await assignClientToProject({
          projectId: project.id,
          clientEmail: clientEmailForInvite,
          name: clientNameForInvite,
        });
        // Only welcome them the first time they're linked to any project, so
        // provisioning an already-onboarded client never re-spams their inbox.
        const linkCount = await prisma.project.count({
          where: { clientUsers: { some: { id: assigned.clientUserId } } },
        });
        if (linkCount === 1) {
          await sendClientWelcomeEmail({
            email: clientEmailForInvite,
            name: clientNameForInvite,
            projectNames: [project.name],
            // Sent because a team member created the client's project with them:
            // "requested" mail (not held by the notice).
            context: { projectId: project.id, kind: "requested" },
          });
        }
      } catch (err) {
        console.error("[createProject] client access provisioning failed:", err);
      }
    }

    // Step 2: Create the default "General" subproject
    const subproject = await prisma.subproject.create({
      data: { name: "General", position: 0, projectId: project.id },
    });

    // Step 3: Create columns linked to the subproject, preserving order
    const createdColumns: { id: string }[] = [];
    for (const col of columnsToCreate) {
      const newCol = await prisma.column.create({
        data: {
          name: col.name,
          position: col.position,
          color: col.color,
          isDone: col.isDone,
          projectId: project.id,
          subprojectId: subproject.id,
        },
        select: { id: true },
      });
      createdColumns.push(newCol);
    }

    // Clone template tasks if a template was selected
    if (templateData && templateData.tasks.length > 0) {
      // Build column map: template column id -> new project column id
      const columnMap = new Map<string, string>();
      templateData.columns.forEach((tCol, index) => {
        columnMap.set(tCol.id, createdColumns[index].id);
      });

      const memberIdSet = new Set(allMemberIds);

      // Collect all assignee IDs from template tasks (direct + department + subtask)
      const allTemplateAssigneeIds = new Set<string>();
      for (const task of templateData.tasks) {
        for (const a of task.assignees) {
          allTemplateAssigneeIds.add(a.id);
        }
        for (const dept of task.departments) {
          for (const u of dept.users) {
            allTemplateAssigneeIds.add(u.id);
          }
        }
        for (const sub of task.subtasks) {
          if (sub.assigneeId) allTemplateAssigneeIds.add(sub.assigneeId);
        }
      }

      // Auto-add template assignees as project members if they aren't already
      const newMemberIds = Array.from(allTemplateAssigneeIds).filter(
        (id) => !memberIdSet.has(id)
      );
      if (newMemberIds.length > 0) {
        await prisma.project.update({
          where: { id: project.id },
          data: {
            members: {
              connect: newMemberIds.map((id) => ({ id })),
            },
          },
        });
        for (const id of newMemberIds) {
          memberIdSet.add(id);
        }
      }

      const now = new Date();

      for (const task of templateData.tasks) {
        const targetColumnId = columnMap.get(task.columnId);
        if (!targetColumnId) continue;

        // Resolve assignees: direct + department members
        const assigneeIdSet = new Set<string>();
        for (const a of task.assignees) {
          assigneeIdSet.add(a.id);
        }
        for (const dept of task.departments) {
          for (const u of dept.users) {
            assigneeIdSet.add(u.id);
          }
        }

        // Calculate due date from dueDays
        let dueDate: Date | null = null;
        if (task.dueDays != null && task.dueDays > 0) {
          dueDate = new Date(now.getTime() + task.dueDays * 24 * 60 * 60 * 1000);
        }

        const taskDepartmentIds = task.departments.map((d) => d.id);

        await prisma.task.create({
          data: {
            title: task.title,
            description: task.description,
            position: task.position,
            priority: task.priority,
            dueDate,
            columnId: targetColumnId,
            projectId: project.id,
            subprojectId: subproject.id,
            creatorId: session.user.id,
            ...(assigneeIdSet.size > 0 && {
              assignees: { connect: Array.from(assigneeIdSet).map((id) => ({ id })) },
            }),
            ...(taskDepartmentIds.length > 0 && {
              departments: { connect: taskDepartmentIds.map((id) => ({ id })) },
            }),
            subtasks: {
              create: task.subtasks.map((sub) => ({
                title: sub.title,
                position: sub.position,
                assigneeId: sub.assigneeId ?? null,
                description: sub.description ?? null,
                links: sub.links?.length > 0 ? {
                  create: sub.links.map((l: { url: string; title: string | null; position: number }) => ({
                    url: l.url,
                    title: l.title,
                    position: l.position,
                  })),
                } : undefined,
              })),
            },
          },
        });
      }
    }

    // Get inviter info for emails
    const inviter = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { name: true, email: true },
    });
    const inviterName = inviter?.name || inviter?.email || "Someone";

    // Queue invitation emails for all added members (excluding the owner)
    const allInvitedIds = [...new Set([...memberIds, ...deptMemberIds])];
    for (const memberId of allInvitedIds) {
      if (memberId !== session.user.id) {
        await queueEmail(memberId, "PROJECT_INVITATION", {
          projectId: project.id,
          metadata: { inviterName },
        });
      }
    }

    revalidatePath("/projects");
    revalidatePath("/dashboard");
    revalidatePath("/portal");
    revalidatePath("/analytics/clients");
    return { success: true };
  } catch (err) {
    console.error("[createProject] failed:", err instanceof Error ? err.message : err);
    return { error: "Failed to create project" };
  }
}

export async function updateProject(
  projectId: string,
  formData: FormData
): Promise<ProjectState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  const name = formData.get("name") as string;
  const description = formData.get("description") as string;

  if (!name || name.trim().length === 0) {
    return { error: "Project name is required" };
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: {
        members: {
          select: { id: true, role: true },
        },
      },
    });

    if (!project) {
      return { error: "Project not found" };
    }

    // Check if user is admin
    const currentUser = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: true },
    });
    const isAdmin = currentUser?.role === "ADMIN";

    // Admins can update any project
    if (!isAdmin && project.ownerId !== session.user.id) {
      return { error: "You don't have permission to update this project" };
    }

    // Track changes
    const changes: string[] = [];
    if (name.trim() !== project.name) {
      changes.push(`Name changed to "${name.trim()}"`);
    }
    const newDescription = description?.trim() || null;
    if (newDescription !== project.description) {
      changes.push(newDescription ? "Description updated" : "Description removed");
    }

    await prisma.project.update({
      where: { id: projectId },
      data: {
        name: name.trim(),
        description: newDescription,
      },
    });

    // Notify project members about the update (if there were changes)
    if (changes.length > 0) {
      // Get updater info
      const updater = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { name: true, email: true },
      });
      const updaterName = updater?.name || updater?.email || "Someone";

      // Notify all project members (except the updater)
      for (const member of project.members) {
        if (member.id !== session.user.id) {
          await queueEmailWithRoleCheck(
            member.id,
            "PROJECT_UPDATED",
            "PROJECT_UPDATED",
            {
              projectId,
              metadata: { updaterName, changes },
            }
          );
        }
      }
    }

    revalidatePath(`/projects/${projectId}`);
    revalidatePath("/projects");
    revalidatePath("/dashboard");
    return { success: true };
  } catch {
    return { error: "Failed to update project" };
  }
}

export async function deleteProject(projectId: string): Promise<ProjectState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });

    if (!project) {
      return { error: "Project not found" };
    }

    // Check if user is admin
    const currentUser = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: true },
    });
    const isAdmin = currentUser?.role === "ADMIN";

    // Admins can delete any project
    if (!isAdmin && project.ownerId !== session.user.id) {
      return { error: "You don't have permission to delete this project" };
    }

    await prisma.project.delete({
      where: { id: projectId },
    });

    revalidatePath("/projects");
    revalidatePath("/dashboard");
    return { success: true };
  } catch {
    return { error: "Failed to delete project" };
  }
}

export async function copyProject(projectId: string): Promise<ProjectState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: {
        subprojects: {
          orderBy: { position: "asc" },
          include: {
            columns: { orderBy: { position: "asc" } },
          },
        },
        tasks: {
          include: {
            subtasks: { orderBy: { position: "asc" } },
          },
        },
      },
    });

    if (!project) {
      return { error: "Project not found" };
    }

    // Create the new project
    const newProject = await prisma.project.create({
      data: {
        name: `${project.name} (Copy)`,
        description: project.description,
        ownerId: session.user.id,
        // The copy has no client; it stays with the original's agency.
        agencyId: project.agencyId,
      },
    });

    // Copy each subproject with its columns, then copy tasks
    const columnMap = new Map<string, string>(); // old column id → new column id

    for (const sp of project.subprojects) {
      const newSp = await prisma.subproject.create({
        data: { name: sp.name, position: sp.position, projectId: newProject.id },
      });

      for (const col of sp.columns) {
        const newCol = await prisma.column.create({
          data: {
            name: col.name,
            position: col.position,
            color: col.color,
            isDone: col.isDone,
            projectId: newProject.id,
            subprojectId: newSp.id,
          },
          select: { id: true },
        });
        columnMap.set(col.id, newCol.id);
      }
    }

    // Copy tasks
    for (const task of project.tasks) {
      const newColumnId = columnMap.get(task.columnId);
      if (!newColumnId) continue;

      // Find the new subproject id for this column
      const newCol = await prisma.column.findUnique({
        where: { id: newColumnId },
        select: { subprojectId: true },
      });
      if (!newCol) continue;

      await prisma.task.create({
        data: {
          title: task.title,
          description: task.description,
          position: task.position,
          priority: task.priority,
          dueDate: task.dueDate,
          // Keep when it was finished (the done-column trigger keeps an explicit value),
          // otherwise a copied done task is stamped now and spikes the weekly trend.
          completedAt: task.completedAt,
          columnId: newColumnId,
          projectId: newProject.id,
          subprojectId: newCol.subprojectId,
          creatorId: session.user.id,
          subtasks: {
            create: task.subtasks.map((sub) => ({
              title: sub.title,
              completed: false,
              position: sub.position,
            })),
          },
        },
      });
    }

    revalidatePath("/projects");
    revalidatePath("/dashboard");
    return { success: true };
  } catch {
    return { error: "Failed to copy project" };
  }
}

/**
 * Get project data for the settings page (owner or admin only)
 */
export async function getProjectForSettings(projectId: string) {
  const session = await auth();
  if (!session?.user) return null;

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  const isAdmin = currentUser?.role === "ADMIN";

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      owner: { select: { id: true } },
      members: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
          role: true,
          departments: { select: { id: true, name: true } },
        },
      },
      departments: {
        select: {
          id: true,
          name: true,
          _count: { select: { users: true } },
        },
      },
    },
  });

  if (!project) return null;

  const isOwner = project.ownerId === session.user.id;
  const isMember = project.members.some((m) => m.id === session.user.id);

  if (!isAdmin && !isOwner && !isMember) return null;

  return {
    id: project.id,
    name: project.name,
    description: project.description,
    ownerId: project.ownerId,
    members: project.members,
    departments: project.departments,
    isOwner,
    canManageMembers: isAdmin || isOwner,
  };
}

/**
 * Add members to an existing project
 */
export async function addProjectMembers(
  projectId: string,
  memberIds: string[]
): Promise<ProjectState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  if (!memberIds || memberIds.length === 0) {
    return { error: "No members to add" };
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: {
        ownerId: true,
        name: true,
        members: { select: { id: true } },
      },
    });

    if (!project) {
      return { error: "Project not found" };
    }

    const currentUser = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: true },
    });
    const isAdmin = currentUser?.role === "ADMIN";

    if (!isAdmin && project.ownerId !== session.user.id) {
      return { error: "Only the project owner or an admin can add members" };
    }

    // Filter out members who are already in the project
    const existingMemberIds = project.members.map((m) => m.id);
    const newMemberIds = memberIds.filter((id) => !existingMemberIds.includes(id));

    if (newMemberIds.length === 0) {
      return { success: true }; // All members already in project
    }

    // Add new members
    await prisma.project.update({
      where: { id: projectId },
      data: {
        members: {
          connect: newMemberIds.map((id) => ({ id })),
        },
      },
    });

    // Get inviter info for emails
    const inviter = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { name: true, email: true },
    });
    const inviterName = inviter?.name || inviter?.email || "Someone";

    // Queue invitation emails for new members + log activity
    const newMembers = await prisma.user.findMany({
      where: { id: { in: newMemberIds } },
      select: { id: true, name: true, email: true },
    });
    for (const member of newMembers) {
      await queueEmail(member.id, "PROJECT_INVITATION", {
        projectId,
        metadata: { inviterName },
      });
      logActivity({
        projectId,
        userId: session.user.id,
        type: ActivityTypes.MEMBER_ADDED,
        metadata: { memberName: member.name ?? member.email ?? "Unknown" },
      });
    }

    revalidatePath(`/projects/${projectId}`);
    revalidatePath("/projects");
    return { success: true };
  } catch {
    return { error: "Failed to add members" };
  }
}

/**
 * Remove a member from a project
 */
export async function removeProjectMember(
  projectId: string,
  memberId: string
): Promise<ProjectState> {
  const session = await auth();
  if (!session?.user) {
    return { error: "Unauthorized" };
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { ownerId: true },
    });

    if (!project) {
      return { error: "Project not found" };
    }

    const currentUser2 = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: true },
    });
    const isAdmin2 = currentUser2?.role === "ADMIN";

    if (!isAdmin2 && project.ownerId !== session.user.id) {
      return { error: "Only the project owner or an admin can remove members" };
    }

    if (memberId === project.ownerId) {
      return { error: "Cannot remove the project owner" };
    }

    await prisma.project.update({
      where: { id: projectId },
      data: {
        members: {
          disconnect: { id: memberId },
        },
      },
    });

    revalidatePath(`/projects/${projectId}`);
    revalidatePath("/projects");
    return { success: true };
  } catch {
    return { error: "Failed to remove member" };
  }
}

/**
 * Update the status of a project (Admin/Manager only)
 */
export async function updateProjectStatus(
  projectId: string,
  status: string
): Promise<ProjectState> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    return { error: "Only Admins and Managers can update project status" };
  }

  if (!isProjectStatus(status)) {
    return { error: "Invalid status" };
  }

  try {
    await setProjectStatus(projectId, status);
    return { success: true };
  } catch {
    return { error: "Failed to update project status" };
  }
}

// ── CLIENT-user linking (separate from members) ──────────────────────────────

// List all active users with role=CLIENT, for the project-clients picker.
// ADMIN/MANAGER only.
export async function listClientUsers(): Promise<
  { id: string; name: string | null; email: string; image: string | null }[]
> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    return [];
  }

  return prisma.user.findMany({
    where: { isActive: true, role: "CLIENT" },
    select: { id: true, name: true, email: true, image: true },
    orderBy: [{ name: "asc" }, { email: "asc" }],
  });
}

// Link a CLIENT-role user to a project. Rejects non-CLIENT targets so the
// relation never gets contaminated with internal team users.
export async function addProjectClient(
  projectId: string,
  userId: string
): Promise<ProjectState> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    return { error: "Forbidden" };
  }

  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, isActive: true },
  });
  if (!target || !target.isActive) return { error: "User not found" };
  if (target.role !== "CLIENT") {
    return { error: "Only CLIENT users can be linked here" };
  }
  await prisma.project.update({
    where: { id: projectId },
    data: { clientUsers: { connect: { id: userId } } },
  });

  // Welcome email — fires only on the user's first project link.
  // Idempotent because the connect above is already committed; counting
  // links AFTER and gating on === 1 means re-linking the same user to a
  // second project won't trigger another invite.
  try {
    const linkCount = await prisma.project.count({
      where: { clientUsers: { some: { id: userId } } },
    });
    if (linkCount === 1) {
      const [client, project] = await Promise.all([
        prisma.user.findUnique({
          where: { id: userId },
          select: { email: true, name: true },
        }),
        prisma.project.findUnique({
          where: { id: projectId },
          select: { name: true },
        }),
      ]);
      if (client?.email && project?.name) {
        // In the project's agency's name, once its client email is on (E2).
        await sendClientWelcomeEmail({
          email: client.email,
          name: client.name,
          projectNames: [project.name],
          // A team member linked them: "requested" mail (not held by the notice).
          context: { projectId, kind: "requested" },
        });
      }
    }
  } catch (err) {
    // Don't fail the link operation if the email fails — admins can re-send manually.
    console.error("[addProjectClient] welcome email failed:", err);
  }

  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  return { success: true };
}

export async function removeProjectClient(
  projectId: string,
  userId: string
): Promise<ProjectState> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    return { error: "Forbidden" };
  }

  await prisma.project.update({
    where: { id: projectId },
    data: { clientUsers: { disconnect: { id: userId } } },
  });

  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  return { success: true };
}

// Read-only fetch for the Manage Clients dialog.
export async function getProjectClientLinks(
  projectId: string
): Promise<{ id: string; name: string | null; email: string; image: string | null }[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    return [];
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      clientUsers: {
        select: { id: true, name: true, email: true, image: true },
        orderBy: [{ name: "asc" }, { email: "asc" }],
      },
    },
  });
  return project?.clientUsers ?? [];
}
