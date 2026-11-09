import { NextResponse } from "next/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { validateApiKey, validateApiKeyDetails } from "@/lib/api-auth";
import {
  sendViaAgentKey,
  listClientsWithWhatsapp,
} from "@/lib/whatsapp/agent-send";
import { readViaAgentKey } from "@/lib/whatsapp/agent-read";
import { listFilesInFolder } from "@/lib/google-drive";
import { Priority } from "@prisma/client";
import {
  createTemplateFromPayload,
  DEFAULT_TEMPLATE_COLUMNS,
  TemplateValidationError,
} from "@/lib/templates/create";
import {
  createEmailTemplateFromPayload,
  EmailTemplateValidationError,
} from "@/lib/email-templates/create";
import {
  createSubproject,
  applyTemplateToSubproject,
  SubprojectValidationError,
} from "@/lib/subprojects/create";
import {
  assignClientToProject,
  ClientAssignValidationError,
} from "@/lib/onboarding/assign-client";
import {
  parseServiceSelections,
  addProjectServices,
  listProjectServiceRows,
} from "@/lib/onboarding/services";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { getPackages } from "@/lib/onboarding/catalog";
import {
  getProjectFormsData,
  setProjectFormAnswers,
  FormWriteError,
} from "@/lib/onboarding/forms";
import {
  listMagnetClients,
  computeKpis,
  resolveWindow,
} from "@/lib/magnet/queries";
import { computeDetailedAnalytics } from "@/lib/magnet/detailed-queries";
import { isMagnetConfigured } from "@/lib/magnet/db";
import { registerGhlTools } from "@/lib/crm/mcp-tools";
import { registerAgencyTools } from "@/lib/agencies/mcp-tools";
import { registerPhotoTools } from "@/lib/photos/mcp-tools";
import { registerSeoFixTools } from "@/lib/seo-autopilot/mcp-tools";
import { registerBlogTools } from "@/lib/blog/mcp-tools";
import { redactSectionDataString } from "@/lib/vault/redact";
import { registerVaultTools } from "@/lib/vault/mcp-tools";
import { serpSearch } from "@/lib/serp";
import { logForumMention, listForumMentions } from "@/lib/forum-mentions/log";
import { getClientAccountForAutomation } from "@/lib/client-accounts/lookup";
import { applyClientAccountPatch } from "@/lib/clients/update";
import { PROJECT_STATUSES, setProjectStatus } from "@/lib/projects/status";
import {
  BrainApiError,
  SECTION_MAX_CHARS,
  readClientAiContext,
  updateClientAiContextSections,
} from "@/lib/clients/brain-api";
import { runSiteHealthCheck } from "@/lib/pagespeed/api";
import type {
  AnalyticsWindow,
  CustomRange,
  WindowRange,
} from "@/lib/magnet/types";

// ─── Helpers ────────────────────────────────────────────────────────────────

const VALID_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
const DONE_NAMES = ["done", "complete", "completed", "finished"];
const isDoneColumn = (name: string) =>
  DONE_NAMES.some((d) => name.toLowerCase().includes(d));

const TASK_INCLUDE = {
  column: { select: { id: true, name: true } },
  assignees: { select: { id: true, name: true, email: true } },
  departments: { select: { id: true, name: true } },
  subtasks: {
    orderBy: { position: "asc" as const },
    select: {
      id: true, title: true, description: true,
      completed: true, position: true, assigneeId: true,
      assignee: { select: { id: true, name: true, email: true } },
    },
  },
  creator: { select: { id: true, name: true, email: true } },
};

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}
function err(message: string) {
  return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
}

// ─── Analytics window resolution ──────────────────────────────────────────────

const ANALYTICS_WINDOW_LABELS: Record<AnalyticsWindow, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  mtd: "Month to date",
  custom: "Custom range",
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Resolve a window key (+ optional custom start/end) into a concrete
 * WindowRange and a human label. Mirrors the gated server-action logic in
 * `src/actions/analytics.ts` without importing its session-bound helpers:
 *  - unknown window → "30d"
 *  - both start & end must be valid YYYY-MM-DD to form a custom range
 *  - reversed dates are swapped; an invalid custom range falls back to 30d
 */
function resolveAnalyticsWindow(
  window: string | undefined,
  start: string | undefined,
  end: string | undefined
): { range: WindowRange; label: string } {
  // A valid start+end pair always wins and is treated as a custom range.
  let custom: CustomRange | undefined;
  if (start && end && ISO_DATE.test(start) && ISO_DATE.test(end)) {
    custom = end < start ? { start: end, end: start } : { start, end };
  }

  const key: AnalyticsWindow = custom
    ? "custom"
    : window === "7d" || window === "30d" || window === "mtd"
      ? window
      : "30d";

  const range = resolveWindow(key, new Date(), custom);
  const label =
    key === "custom" && custom
      ? `${custom.start} → ${custom.end}`
      : ANALYTICS_WINDOW_LABELS[key];
  return { range, label };
}

// ─── MCP Server factory ─────────────────────────────────────────────────────

type ApiKeyDetails = {
  id: string;
  createdBy: { id: string; name: string | null; email: string };
};

async function buildServer(apiKey?: ApiKeyDetails) {
  const server = new McpServer({ name: "mm-tracker", version: "1.0.0" });

  // Build the set_project_services menu from the LIVE catalog so it never drifts
  // from the actual groups/offerings (a stale hardcoded list is what led agents
  // to send bare, tier-less codes that provisioned nothing).
  const serviceCatalog = await loadCatalog();
  const serviceMenu = serviceCatalog.groups
    .map((g) => {
      const keys = getPackages(serviceCatalog, g.key).map((p) => p.key);
      return keys.length ? `${g.key} (${g.label}): ${keys.join("|")}` : `${g.key} (${g.label})`;
    })
    .join("; ");

  // ── 1. search_projects ──────────────────────────────────────────────────
  server.tool(
    "search_projects",
    "Search for projects by name. Returns matching projects with id, name, description, owner, and the agency the client belongs to (WHITE_LABEL = a partner's client: never contact them).",
    { query: z.string().describe("Project name to search for"), limit: z.number().optional().describe("Max results (default 20)") },
    async ({ query, limit = 20 }) => {
      const projects = await prisma.project.findMany({
        where: { name: { contains: query, mode: "insensitive" } },
        take: Math.min(limit, 50),
        select: {
          id: true, name: true, description: true, createdAt: true,
          clientAccountId: true,
          clientAccount: { select: { agency: { select: { id: true, name: true, kind: true } } } },
          owner: { select: { id: true, name: true, email: true } },
          _count: { select: { subprojects: true, members: true } },
        },
      });
      return ok(projects.map(({ clientAccount, ...p }) => ({ ...p, agency: clientAccount?.agency ?? null })));
    }
  );

  // ── 2. get_project ───────────────────────────────────────────────────────
  server.tool(
    "get_project",
    "Get full details of a project including members, departments, and the agency its client belongs to (null for an internal project). WHITE_LABEL = a partner's client: never contact them.",
    { projectId: z.string().describe("Project ID") },
    async ({ projectId }) => {
      const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: {
          id: true, name: true, description: true, createdAt: true,
          ghlLocationId: true, clientAccountId: true,
          clientAccount: { select: { agency: { select: { id: true, name: true, kind: true } } } },
          owner: { select: { id: true, name: true, email: true } },
          members: { select: { id: true, name: true, email: true } },
          departments: { select: { id: true, name: true } },
          _count: { select: { subprojects: true } },
        },
      });
      if (!project) return err("Project not found");
      const { clientAccount, ...rest } = project;
      return ok({ ...rest, agency: clientAccount?.agency ?? null });
    }
  );

  // ── 3. list_subprojects ──────────────────────────────────────────────────
  server.tool(
    "list_subprojects",
    "List all boards (subprojects) inside a project.",
    { projectId: z.string().describe("Project ID") },
    async ({ projectId }) => {
      const subprojects = await prisma.subproject.findMany({
        where: { projectId },
        orderBy: { position: "asc" },
        select: {
          id: true, name: true, description: true,
          departments: { select: { id: true, name: true } },
          members: { select: { id: true, name: true, email: true } },
          _count: { select: { tasks: true, columns: true } },
        },
      });
      return ok(subprojects);
    }
  );

  // ── 4. list_tasks ────────────────────────────────────────────────────────
  server.tool(
    "list_tasks",
    "List all tasks in a subproject board, ordered by column then position.",
    {
      projectId: z.string(),
      subprojectId: z.string(),
      columnName: z.string().optional().describe("Filter by column name (e.g. 'To Do', 'In Progress', 'Done')"),
    },
    async ({ projectId, subprojectId, columnName }) => {
      const where: Record<string, unknown> = { projectId, subprojectId };
      if (columnName) {
        where.column = { name: { equals: columnName, mode: "insensitive" } };
      }
      const tasks = await prisma.task.findMany({
        where,
        include: TASK_INCLUDE,
        orderBy: [{ column: { position: "asc" } }, { position: "asc" }],
      });
      return ok(tasks);
    }
  );

  // ── 5. get_task ──────────────────────────────────────────────────────────
  server.tool(
    "get_task",
    "Get full details of a task including subtasks, assignees, departments, and attachments.",
    { projectId: z.string(), subprojectId: z.string(), taskId: z.string() },
    async ({ projectId, subprojectId, taskId }) => {
      const task = await prisma.task.findUnique({
        where: { id: taskId },
        include: {
          ...TASK_INCLUDE,
          attachments: {
            select: {
              id: true, originalName: true, mimeType: true,
              size: true, url: true, storageType: true, driveFileId: true, createdAt: true,
              uploadedBy: { select: { name: true } },
            },
          },
        },
      });
      if (!task || task.projectId !== projectId || task.subprojectId !== subprojectId)
        return err("Task not found");
      return ok(task);
    }
  );

  // ── 6. create_task ───────────────────────────────────────────────────────
  server.tool(
    "create_task",
    "Create a new task in a subproject board.",
    {
      projectId: z.string(),
      subprojectId: z.string(),
      title: z.string().describe("Task title"),
      description: z.string().optional(),
      priority: z.enum(VALID_PRIORITIES).optional().describe("LOW | MEDIUM | HIGH | URGENT (default MEDIUM)"),
      dueDate: z.string().optional().describe("ISO date string e.g. 2026-04-15"),
      columnName: z.string().optional().describe("Target column name (default: first column)"),
      columnId: z.string().optional().describe("Target column ID (takes priority over columnName)"),
      assigneeIds: z.array(z.string()).optional(),
      departmentIds: z.array(z.string()).optional(),
    },
    async ({ projectId, subprojectId, title, description, priority, dueDate, columnName, columnId, assigneeIds, departmentIds }) => {
      const project = await prisma.project.findUnique({ where: { id: projectId }, select: { ownerId: true } });
      if (!project) return err("Project not found");

      const subproject = await prisma.subproject.findUnique({ where: { id: subprojectId }, select: { projectId: true } });
      if (!subproject || subproject.projectId !== projectId) return err("Subproject not found");

      let resolvedColumnId = columnId || null;
      if (!resolvedColumnId && columnName) {
        const col = await prisma.column.findFirst({
          where: { subprojectId, name: { equals: columnName, mode: "insensitive" } },
          select: { id: true },
        });
        if (!col) return err(`Column "${columnName}" not found`);
        resolvedColumnId = col.id;
      }
      if (!resolvedColumnId) {
        const col = await prisma.column.findFirst({ where: { subprojectId }, orderBy: { position: "asc" }, select: { id: true } });
        if (!col) return err("No columns found in this subproject");
        resolvedColumnId = col.id;
      }

      const maxPos = await prisma.task.aggregate({ where: { columnId: resolvedColumnId }, _max: { position: true } });
      const position = (maxPos._max.position ?? -1) + 1;

      const task = await prisma.task.create({
        data: {
          title, description: description || null,
          priority: (priority as Priority) || "MEDIUM",
          dueDate: dueDate ? new Date(dueDate) : null,
          position, columnId: resolvedColumnId, projectId, subprojectId,
          creatorId: project.ownerId,
          ...(assigneeIds?.length && { assignees: { connect: assigneeIds.map((id) => ({ id })) } }),
          ...(departmentIds?.length && { departments: { connect: departmentIds.map((id) => ({ id })) } }),
        },
        include: TASK_INCLUDE,
      });
      return ok(task);
    }
  );

  // ── 7. update_task ───────────────────────────────────────────────────────
  server.tool(
    "update_task",
    "Update any fields of an existing task — title, description, priority, due date, column, assignees, or departments.",
    {
      projectId: z.string(),
      subprojectId: z.string(),
      taskId: z.string(),
      title: z.string().optional(),
      description: z.string().nullable().optional(),
      priority: z.enum(VALID_PRIORITIES).optional(),
      dueDate: z.string().nullable().optional().describe("ISO date or null to clear"),
      columnName: z.string().optional().describe("Move to column by name"),
      columnId: z.string().optional().describe("Move to column by ID"),
      assigneeIds: z.array(z.string()).optional().describe("Fully replaces assignees. Pass [] to remove all."),
      departmentIds: z.array(z.string()).optional().describe("Fully replaces departments. Pass [] to remove all."),
    },
    async ({ projectId, subprojectId, taskId, title, description, priority, dueDate, columnName, columnId, assigneeIds, departmentIds }) => {
      const existing = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true, subprojectId: true } });
      if (!existing || existing.projectId !== projectId || existing.subprojectId !== subprojectId)
        return err("Task not found");

      const data: Record<string, unknown> = {};
      if (title !== undefined) data.title = title;
      if (description !== undefined) data.description = description;
      if (priority !== undefined) data.priority = priority as Priority;
      if (dueDate !== undefined) data.dueDate = dueDate ? new Date(dueDate) : null;
      if (assigneeIds !== undefined) data.assignees = { set: assigneeIds.map((id) => ({ id })) };
      if (departmentIds !== undefined) data.departments = { set: departmentIds.map((id) => ({ id })) };

      if (columnId || columnName) {
        let resolvedId = columnId;
        if (!resolvedId && columnName) {
          const col = await prisma.column.findFirst({
            where: { subprojectId, name: { equals: columnName, mode: "insensitive" } },
            select: { id: true },
          });
          if (!col) return err(`Column "${columnName}" not found`);
          resolvedId = col.id;
        }
        if (resolvedId) data.columnId = resolvedId;
      }

      const task = await prisma.task.update({ where: { id: taskId }, data, include: TASK_INCLUDE });
      return ok(task);
    }
  );

  // ── 8. create_subtask ────────────────────────────────────────────────────
  server.tool(
    "create_subtask",
    "Add a subtask to an existing task.",
    {
      projectId: z.string(),
      subprojectId: z.string(),
      taskId: z.string(),
      title: z.string(),
      description: z.string().optional(),
      assigneeId: z.string().optional().describe("User ID to assign the subtask to"),
    },
    async ({ projectId, subprojectId, taskId, title, description, assigneeId }) => {
      const task = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true, subprojectId: true } });
      if (!task || task.projectId !== projectId || task.subprojectId !== subprojectId)
        return err("Task not found");

      const maxPos = await prisma.subtask.aggregate({ where: { taskId }, _max: { position: true } });
      const position = (maxPos._max.position ?? -1) + 1;

      const subtask = await prisma.subtask.create({
        data: { title, description: description || null, position, taskId, assigneeId: assigneeId || null },
        select: {
          id: true, title: true, description: true, completed: true,
          position: true, assigneeId: true,
          assignee: { select: { id: true, name: true, email: true } },
        },
      });
      return ok(subtask);
    }
  );

  // ── 9. update_subtask ────────────────────────────────────────────────────
  server.tool(
    "update_subtask",
    "Update a subtask — mark complete, change title, reassign, or clear assignee.",
    {
      projectId: z.string(),
      subprojectId: z.string(),
      taskId: z.string(),
      subtaskId: z.string(),
      title: z.string().optional(),
      description: z.string().nullable().optional(),
      completed: z.boolean().optional().describe("true = mark done, false = mark incomplete"),
      assigneeId: z.string().nullable().optional().describe("User ID or null to unassign"),
    },
    async ({ projectId, subprojectId, taskId, subtaskId, title, description, completed, assigneeId }) => {
      const subtask = await prisma.subtask.findUnique({
        where: { id: subtaskId },
        select: { taskId: true, task: { select: { projectId: true, subprojectId: true } } },
      });
      if (!subtask || subtask.taskId !== taskId || subtask.task.projectId !== projectId || subtask.task.subprojectId !== subprojectId)
        return err("Subtask not found");

      const data: Record<string, unknown> = {};
      if (title !== undefined) data.title = title;
      if (description !== undefined) data.description = description;
      if (completed !== undefined) data.completed = completed;
      if (assigneeId !== undefined) data.assigneeId = assigneeId;

      const updated = await prisma.subtask.update({
        where: { id: subtaskId },
        data,
        select: {
          id: true, title: true, description: true, completed: true,
          position: true, assigneeId: true,
          assignee: { select: { id: true, name: true, email: true } },
        },
      });
      return ok(updated);
    }
  );

  // ── 10. get_project_progress ─────────────────────────────────────────────
  server.tool(
    "get_project_progress",
    "Get overall progress for a project — completed tasks and subtasks across all boards. Useful for client reports.",
    { projectId: z.string() },
    async ({ projectId }) => {
      const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, name: true } });
      if (!project) return err("Project not found");

      const subprojects = await prisma.subproject.findMany({
        where: { projectId },
        orderBy: { position: "asc" },
        select: {
          id: true, name: true,
          columns: {
            orderBy: { position: "asc" },
            select: {
              name: true,
              tasks: { select: { id: true, subtasks: { select: { completed: true } } } },
            },
          },
        },
      });

      let totalTasks = 0, totalCompleted = 0, totalSub = 0, totalSubDone = 0;
      const subprojectStats = subprojects.map((sp) => {
        const cols = sp.columns.map((c) => ({ name: c.name, taskCount: c.tasks.length, isDone: isDoneColumn(c.name), tasks: c.tasks }));
        const spTotal = cols.reduce((s, c) => s + c.taskCount, 0);
        const spDone = cols.filter((c) => c.isDone).reduce((s, c) => s + c.taskCount, 0);
        const allSub = cols.flatMap((c) => c.tasks.flatMap((t) => t.subtasks));
        totalTasks += spTotal; totalCompleted += spDone;
        totalSub += allSub.length; totalSubDone += allSub.filter((s) => s.completed).length;
        return {
          id: sp.id, name: sp.name, totalTasks: spTotal, completedTasks: spDone,
          progressPercent: spTotal > 0 ? Math.round((spDone / spTotal) * 100) : 0,
          columns: cols.map((c) => ({ name: c.name, taskCount: c.taskCount })),
          subtasks: { total: allSub.length, completed: allSub.filter((s) => s.completed).length, percent: allSub.length > 0 ? Math.round((allSub.filter((s) => s.completed).length / allSub.length) * 100) : 0 },
        };
      });

      return ok({
        projectId: project.id, name: project.name,
        totals: { tasks: totalTasks, completedTasks: totalCompleted, percent: totalTasks > 0 ? Math.round((totalCompleted / totalTasks) * 100) : 0, subtasks: totalSub, completedSubtasks: totalSubDone },
        subprojects: subprojectStats,
      });
    }
  );

  // ── 11. get_subproject_progress ──────────────────────────────────────────
  server.tool(
    "get_subproject_progress",
    "Get detailed progress for a single board including per-column breakdown and list of completed tasks.",
    { projectId: z.string(), subprojectId: z.string() },
    async ({ projectId, subprojectId }) => {
      const sp = await prisma.subproject.findUnique({
        where: { id: subprojectId },
        select: {
          id: true, name: true, projectId: true,
          columns: {
            orderBy: { position: "asc" },
            select: {
              name: true,
              tasks: { select: { id: true, title: true, priority: true, dueDate: true, subtasks: { select: { completed: true } } } },
            },
          },
        },
      });
      if (!sp || sp.projectId !== projectId) return err("Subproject not found");

      const cols = sp.columns.map((c) => ({ name: c.name, tasks: c.tasks, isDone: isDoneColumn(c.name) }));
      const totalTasks = cols.reduce((s, c) => s + c.tasks.length, 0);
      const completedTasks = cols.filter((c) => c.isDone).reduce((s, c) => s + c.tasks.length, 0);
      const completedTaskList = cols.filter((c) => c.isDone).flatMap((c) => c.tasks.map((t) => ({ id: t.id, title: t.title, priority: t.priority, dueDate: t.dueDate, column: c.name })));
      const allSub = cols.flatMap((c) => c.tasks.flatMap((t) => t.subtasks));

      return ok({
        id: sp.id, name: sp.name, totalTasks, completedTasks,
        progressPercent: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
        columns: cols.map((c) => ({ name: c.name, taskCount: c.tasks.length })),
        subtasks: { total: allSub.length, completed: allSub.filter((s) => s.completed).length, percent: allSub.length > 0 ? Math.round((allSub.filter((s) => s.completed).length / allSub.length) * 100) : 0 },
        completedTaskList,
      });
    }
  );

  // ── 12. list_completed_tasks ─────────────────────────────────────────────
  server.tool(
    "list_completed_tasks",
    "List all completed tasks across a project (tasks in 'Done' columns). Ideal for showing clients what has been accomplished.",
    {
      projectId: z.string(),
      subprojectId: z.string().optional().describe("Optionally filter to a specific board"),
    },
    async ({ projectId, subprojectId }) => {
      const doneColumns = await prisma.column.findMany({
        where: {
          projectId,
          ...(subprojectId ? { subprojectId } : {}),
          name: { contains: "done", mode: "insensitive" },
        },
        select: { id: true, name: true, subprojectId: true },
      });

      if (doneColumns.length === 0) return ok({ completedTasks: [], message: "No 'Done' columns found" });

      const tasks = await prisma.task.findMany({
        where: { columnId: { in: doneColumns.map((c) => c.id) } },
        orderBy: [{ updatedAt: "desc" }],
        include: TASK_INCLUDE,
      });

      return ok({ completedTasks: tasks, total: tasks.length });
    }
  );

  // ── 13. list_task_attachments ────────────────────────────────────────────
  server.tool(
    "list_task_attachments",
    "List all files attached to a specific task.",
    { projectId: z.string(), subprojectId: z.string(), taskId: z.string() },
    async ({ projectId, subprojectId, taskId }) => {
      const task = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true, subprojectId: true } });
      if (!task || task.projectId !== projectId || task.subprojectId !== subprojectId) return err("Task not found");

      const attachments = await prisma.attachment.findMany({
        where: { taskId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true, originalName: true, mimeType: true, size: true,
          url: true, driveFileId: true, storageType: true, createdAt: true,
          uploadedBy: { select: { id: true, name: true, email: true } },
        },
      });
      return ok(attachments);
    }
  );

  // ── 14. list_chat_files ──────────────────────────────────────────────────
  server.tool(
    "list_chat_files",
    "List all files shared in the project chat messages.",
    { projectId: z.string() },
    async ({ projectId }) => {
      const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
      if (!project) return err("Project not found");

      const attachments = await prisma.projectMessageAttachment.findMany({
        where: { message: { projectId } },
        orderBy: { message: { createdAt: "desc" } },
        select: {
          id: true, originalName: true, mimeType: true, size: true,
          url: true, driveFileId: true, storageType: true,
          message: {
            select: {
              id: true, createdAt: true,
              author: { select: { id: true, name: true, email: true } },
            },
          },
        },
      });
      return ok(attachments);
    }
  );

  // ── 15. list_drive_files ─────────────────────────────────────────────────
  server.tool(
    "list_drive_files",
    "List all files in the Google Drive folder linked to a project.",
    { projectId: z.string() },
    async ({ projectId }) => {
      const project = await prisma.project.findUnique({ where: { id: projectId }, select: { googleDriveFolderId: true } });
      if (!project) return err("Project not found");
      if (!project.googleDriveFolderId) return err("No Google Drive folder is configured for this project");

      const files = await listFilesInFolder(project.googleDriveFolderId);
      if (files === null) return err("Google Drive is not configured on this server or listing failed");
      return ok({ files, count: files.length, folderId: project.googleDriveFolderId });
    }
  );

  // ── 16. search_drive_files ───────────────────────────────────────────────
  server.tool(
    "search_drive_files",
    "Search for files by name in the Google Drive folder linked to a project.",
    {
      projectId: z.string(),
      query: z.string().describe("Filename search term (partial match)"),
    },
    async ({ projectId, query }) => {
      const project = await prisma.project.findUnique({ where: { id: projectId }, select: { googleDriveFolderId: true } });
      if (!project) return err("Project not found");
      if (!project.googleDriveFolderId) return err("No Google Drive folder is configured for this project");

      const files = await listFilesInFolder(project.googleDriveFolderId, query);
      if (files === null) return err("Google Drive is not configured on this server or search failed");
      return ok({ files, count: files.length, query });
    }
  );

  // ── 18. create_template ──────────────────────────────────────────────────
  server.tool(
    "create_template",
    "Create a reusable project template with columns, tasks, subtasks, and links. The template can then be applied to any subproject. Tasks reference columns by columnName (case-insensitive) — that name must exist in this template's columns. Columns default to To Do / In Progress / Done when omitted.",
    {
      name: z.string().describe("Template name"),
      createdById: z
        .string()
        .describe("User ID that owns the template (must exist and be active)"),
      description: z.string().optional().describe("Template description"),
      columns: z
        .array(
          z.object({
            name: z.string().describe("Column name"),
            color: z
              .string()
              .optional()
              .describe("Hex color (defaults to #6366f1)"),
          })
        )
        .optional()
        .describe(
          "Columns for the template. If omitted, defaults to To Do / In Progress / Done."
        ),
      tasks: z
        .array(
          z.object({
            title: z.string().describe("Task title"),
            columnName: z
              .string()
              .describe(
                "Target column — must match one of the columns in this template (case-insensitive)"
              ),
            description: z.string().optional(),
            priority: z
              .enum(VALID_PRIORITIES)
              .optional()
              .describe("LOW | MEDIUM | HIGH | URGENT (default MEDIUM)"),
            dueDays: z
              .number()
              .optional()
              .describe(
                "Days from apply-time when the due date should land (omit for no due date)"
              ),
            assigneeIds: z.array(z.string()).optional(),
            departmentIds: z
              .array(z.string())
              .optional()
              .describe(
                "Department IDs — active members are folded into the task at apply-time"
              ),
            defaultEmailTemplateId: z
              .string()
              .optional()
              .describe("Pre-attach an email template to this task"),
            subtasks: z
              .array(
                z.object({
                  title: z.string(),
                  description: z.string().optional(),
                  assigneeId: z.string().optional(),
                  links: z
                    .array(
                      z.object({
                        url: z.string(),
                        title: z.string().optional(),
                      })
                    )
                    .optional(),
                })
              )
              .optional(),
          })
        )
        .optional()
        .describe("Tasks to seed the template with"),
    },
    async ({ name, createdById, description, columns, tasks }) => {
      const columnsToCreate =
        columns && columns.length > 0
          ? columns.map((c) => ({
              name: c.name,
              color: c.color?.trim() || "#6366f1",
            }))
          : DEFAULT_TEMPLATE_COLUMNS;

      const tasksToCreate = (tasks ?? []).map((t) => ({
        title: t.title,
        description: t.description ?? null,
        columnName: t.columnName,
        priority: (t.priority as Priority) ?? "MEDIUM",
        dueDays: t.dueDays ?? null,
        assigneeIds: t.assigneeIds ?? [],
        departmentIds: t.departmentIds ?? [],
        defaultEmailTemplateId: t.defaultEmailTemplateId ?? null,
        subtasks: (t.subtasks ?? []).map((s) => ({
          title: s.title,
          description: s.description ?? null,
          assigneeId: s.assigneeId ?? null,
          links: (s.links ?? []).map((l) => ({
            url: l.url,
            title: l.title ?? null,
          })),
        })),
      }));

      try {
        const result = await createTemplateFromPayload({
          name,
          description: description ?? null,
          createdById,
          columns: columnsToCreate,
          tasks: tasksToCreate,
        });
        return ok(result);
      } catch (e) {
        if (e instanceof TemplateValidationError) return err(e.message);
        console.error("[MCP] create_template error:", e);
        return err("Failed to create template");
      }
    }
  );

  // ── 19. create_email_template ────────────────────────────────────────────
  server.tool(
    "create_email_template",
    "Create a reusable email template. The body is markdown and supports the variables {{task_title}}, {{task_description}}, {{task_url}}, {{client_name}}, {{client_first_name}}, {{agency_name}} — substituted per task at send-time. Templates can be pre-attached to a task (defaultEmailTemplateId) so the 'Email client' button becomes 'Send completion email'.",
    {
      name: z.string().describe("Template name (1–120 chars)"),
      subject: z.string().describe("Email subject line (1–250 chars)"),
      bodyMarkdown: z
        .string()
        .describe(
          "Markdown body. Supports {{task_title}}, {{task_description}}, {{task_url}}, {{client_name}}, {{client_first_name}}, {{agency_name}}"
        ),
      createdById: z
        .string()
        .describe("User ID that owns the template (must exist and be active)"),
      description: z
        .string()
        .optional()
        .describe("Optional internal description shown in the picker"),
      enabled: z
        .boolean()
        .optional()
        .describe("Whether the template appears in pickers (default true)"),
    },
    async ({
      name,
      subject,
      bodyMarkdown,
      createdById,
      description,
      enabled,
    }) => {
      try {
        const result = await createEmailTemplateFromPayload({
          name,
          subject,
          bodyMarkdown,
          createdById,
          description: description ?? null,
          enabled: enabled ?? true,
        });
        return ok(result);
      } catch (e) {
        if (e instanceof EmailTemplateValidationError) return err(e.message);
        console.error("[MCP] create_email_template error:", e);
        return err("Failed to create email template");
      }
    }
  );

  // ── 20. create_subproject ────────────────────────────────────────────────
  server.tool(
    "create_subproject",
    "Create a new board (subproject) inside a project. Seeds default To Do / In Progress / Done columns, OR — when templateId is supplied — applies that template's columns + tasks + subtasks. Returns the new subprojectId. Use this to spin up boards like 'GHL Onboarding' or 'LSA Monthly Management' across many projects.",
    {
      projectId: z.string().describe("Project ID to create the board in"),
      name: z.string().describe("Board name"),
      description: z.string().optional(),
      templateId: z
        .string()
        .optional()
        .describe("Optional project template to apply on creation (errors if not found). Omit for default columns."),
      departmentIds: z
        .array(z.string())
        .optional()
        .describe("Department IDs to attach — active members are folded into the board and project"),
      memberIds: z
        .array(z.string())
        .optional()
        .describe("Explicit user IDs to add as board members"),
    },
    async ({ projectId, name, description, templateId, departmentIds, memberIds }) => {
      try {
        const result = await createSubproject({
          projectId,
          name,
          description: description ?? null,
          templateId: templateId ?? null,
          departmentIds: departmentIds ?? [],
          memberIds: memberIds ?? [],
        });
        return ok(result);
      } catch (e) {
        if (e instanceof SubprojectValidationError) return err(e.message);
        console.error("[MCP] create_subproject error:", e);
        return err("Failed to create subproject");
      }
    }
  );

  // ── 21. apply_template ────────────────────────────────────────────────────
  server.tool(
    "apply_template",
    "Apply a project template to an EXISTING board (subproject). Template columns are matched against the board's columns by name (case-insensitive) or created fresh; tasks + subtasks are appended. Returns tasksCreated. To create a new board from a template instead, use create_subproject with templateId.",
    {
      projectId: z.string().describe("Project ID the board belongs to"),
      subprojectId: z.string().describe("Target board (subproject) ID"),
      templateId: z.string().describe("Project template ID to apply"),
    },
    async ({ projectId, subprojectId, templateId }) => {
      try {
        const result = await applyTemplateToSubproject({ projectId, subprojectId, templateId });
        return ok(result);
      } catch (e) {
        if (e instanceof SubprojectValidationError) return err(e.message);
        console.error("[MCP] apply_template error:", e);
        return err("Failed to apply template");
      }
    }
  );

  // ── 22. get_project_overview ─────────────────────────────────────────────
  server.tool(
    "get_project_overview",
    "Get the client details tab for a project — website, contact info, keywords, competitors, credentials checklist.",
    { projectId: z.string() },
    async ({ projectId }) => {
      const overview = await prisma.projectOverview.findFirst({
        where: { projectId },
        select: {
          id: true, sectionData: true,
          credentials: { select: { id: true, section: true, label: true, url: true, username: true, notes: true } },
          checklist: { select: { id: true, title: true, completed: true } },
          links: { select: { id: true, url: true, title: true } },
        },
      });
      if (!overview) return err("Project overview not found");
      // Never hand credential passwords to agents — see src/lib/vault/redact.ts.
      return ok({ ...overview, sectionData: redactSectionDataString(overview.sectionData) });
    }
  );

  // ── 23. assign_project_client ────────────────────────────────────────────
  server.tool(
    "assign_project_client",
    "Magnet's own clients only: refused for a white-label (partner) client, who must never get portal access or email from us. Assign a client to a project by email. Stamps the project's clientEmail tag + compound dedup key AND finds-or-creates the CLIENT user account for that email, linking it so the client sees the project in their portal. Idempotent. One client can own many projects, but each must be a distinct business name — assigning a client who already has a different project with this project's name returns a 409 (conflictProjectId points at the existing one). The client signs in via magic link (no password).",
    {
      projectId: z.string().describe("Project ID to assign the client to"),
      clientEmail: z.string().describe("Paying client's email — becomes the CLIENT account login + dedup key"),
      name: z
        .string()
        .optional()
        .describe("Display name — used only when creating a brand-new CLIENT account for this email"),
    },
    async ({ projectId, clientEmail, name }) => {
      try {
        const result = await assignClientToProject({ projectId, clientEmail, name: name ?? null });
        return ok(result);
      } catch (e) {
        if (e instanceof ClientAssignValidationError) {
          return err(
            e.conflictProjectId
              ? `${e.message} (existing projectId: ${e.conflictProjectId})`
              : e.message
          );
        }
        console.error("[MCP] assign_project_client error:", e);
        return err("Failed to assign client");
      }
    }
  );

  // ── 24. set_project_services ─────────────────────────────────────────────
  server.tool(
    "set_project_services",
    `Add a project's purchased marketing services (drives the in-app onboarding wizard's steps). Idempotent — adds any missing offerings, never removes or duplicates. Each entry MUST be an object { code, package } where code is a service group and package is one of that group's tier keys. Available groups and packages: ${serviceMenu}. IMPORTANT: always include the package — a bare code with no package is accepted but records a tier-less service that generates NO onboarding forms and NO boards (it can never be provisioned), so only omit the package for a group that has none listed above. Unknown codes/packages are rejected. Returns the full service list + how many were newly added.`,
    {
      projectId: z.string().describe("Project ID to set services on"),
      services: z
        .array(
          z.union([
            z.string(),
            z.object({ code: z.string(), package: z.string().optional() }),
          ]),
        )
        .describe(
          "Services to add. Prefer { code, package } objects, e.g. [{\"code\":\"PACKAGES\",\"package\":\"foundation\"}]. A bare string code omits the tier and should only be used for groups with no packages.",
        ),
    },
    async ({ projectId, services }) => {
      try {
        const project = await prisma.project.findUnique({
          where: { id: projectId },
          select: { id: true },
        });
        if (!project) return err("Project not found");

        const { valid, invalid } = parseServiceSelections(await loadCatalog(), services);
        if (invalid.length > 0) return err(`Unknown service/package: ${invalid.join(", ")}`);

        const added = await addProjectServices(projectId, valid);
        const rows = await listProjectServiceRows(projectId);
        return ok({ services: rows.map((r) => ({ code: r.code, package: r.packageKey })), added });
      } catch (e) {
        console.error("[MCP] set_project_services error:", e);
        return err("Failed to set services");
      }
    }
  );

  // ── 25. list_project_services ────────────────────────────────────────────
  server.tool(
    "list_project_services",
    "List a project's purchased marketing service codes.",
    { projectId: z.string() },
    async ({ projectId }) => {
      const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true },
      });
      if (!project) return err("Project not found");
      const rows = await listProjectServiceRows(projectId);
      return ok({ services: rows.map((r) => r.code) });
    }
  );

  // ── 26. get_project_forms ────────────────────────────────────────────────
  server.tool(
    "get_project_forms",
    "Get all of a project's onboarding form answers — every step's fields with the submitted answer (value) + per-step status (COMPLETED | SKIPPED | IN_PROGRESS | PENDING), plus a completion summary. Grouped by origin: the shared 'General' basics (business / goals / brand) first (code 'GENERAL'), then one group per purchased service (SEO / WEB / ADS). Superset of the in-app Forms tab, which shows the service groups only.",
    { projectId: z.string().describe("Project ID") },
    async ({ projectId }) => {
      const data = await getProjectFormsData(projectId);
      if (!data) return err("Project not found");
      return ok(data);
    }
  );

  // ── 27. set_project_form_answers ─────────────────────────────────────────
  server.tool(
    "set_project_form_answers",
    "Import/write onboarding form answers for a project from a flat map of fieldKey -> value. Use get_project_forms FIRST to discover the exact field keys, then map your source data onto them. Each field is routed to its step and MERGED into existing answers (a partial write never clobbers untouched fields); touched steps are marked COMPLETED and the team's Overview + client record re-sync. Unknown field keys reject the whole batch with the offending keys listed. Pass proper JSON types: true/false for yes/no fields, arrays for multi-selects.",
    {
      projectId: z.string().describe("Project ID"),
      answers: z
        .record(z.string(), z.any())
        .describe(
          'Map of fieldKey -> value, e.g. { "companyName": "Acme", "seoCurrentCrm": "HighLevel", "seoCollectsContacts": true }',
        ),
    },
    async ({ projectId, answers }) => {
      try {
        const result = await setProjectFormAnswers(projectId, answers);
        return ok(result);
      } catch (e) {
        if (e instanceof FormWriteError) return err(e.message);
        console.error("[MCP] set_project_form_answers error:", e);
        return err("Failed to write form answers");
      }
    }
  );

  // ── 28. search_analytics_clients ─────────────────────────────────────────
  server.tool(
    "search_analytics_clients",
    "Search the analytics (reporting dashboard) clients by business name. Returns matching clients with their magnetClientId — the ID required by get_client_kpis and get_client_platform_report. Use this first to resolve a client name into an ID.",
    {
      query: z.string().describe("Business or client name to search for (substring, case-insensitive)"),
      limit: z.number().optional().describe("Max results (default 20, max 50)"),
    },
    async ({ query, limit = 20 }) => {
      if (!isMagnetConfigured()) return err("Analytics (magnet) database is not configured on this server");
      const q = query.trim().toLowerCase();
      const all = await listMagnetClients();
      const matched = all
        .filter((c) => {
          const bn = (c.business_name ?? "").toLowerCase();
          const cn = (c.client_name ?? "").toLowerCase();
          return bn.includes(q) || cn.includes(q);
        })
        .slice(0, Math.min(limit, 50))
        .map((c) => ({
          magnetClientId: c.id,
          businessName: c.business_name ?? c.client_name ?? `Client ${c.id}`,
          clientName: c.client_name,
          active: c.client_status !== false,
        }));
      return ok({ clients: matched, total: matched.length });
    }
  );

  // ── 29. get_client_kpis ──────────────────────────────────────────────────
  server.tool(
    "get_client_kpis",
    "Get headline reporting KPIs for a single analytics client — paid spend (FB + Google), leads (GHL forms + LSA), calls, GA sessions, GSC clicks + impressions. Each metric carries current, prior (equal-length prior period), and deltaPct. Also returns leadsByDay for the window. Resolve magnetClientId via search_analytics_clients first.",
    {
      magnetClientId: z.number().describe("Magnet client ID (from search_analytics_clients)"),
      window: z.enum(["7d", "30d", "mtd"]).optional().describe("Time window (default 30d). Ignored if start+end are given."),
      start: z.string().optional().describe("Custom range start, YYYY-MM-DD (requires end)"),
      end: z.string().optional().describe("Custom range end, YYYY-MM-DD (requires start)"),
    },
    async ({ magnetClientId, window, start, end }) => {
      if (!isMagnetConfigured()) return err("Analytics (magnet) database is not configured on this server");
      const all = await listMagnetClients();
      const client = all.find((c) => c.id === magnetClientId);
      if (!client) return err(`Analytics client #${magnetClientId} not found`);

      const { range, label } = resolveAnalyticsWindow(window, start, end);
      const kpis = await computeKpis([client], range);
      return ok({
        magnetClientId: client.id,
        businessName: client.business_name ?? client.client_name ?? `Client ${client.id}`,
        windowLabel: label,
        kpis,
      });
    }
  );

  // ── 30. get_client_platform_report ───────────────────────────────────────
  server.tool(
    "get_client_platform_report",
    "Get the per-platform reporting breakdown for a single analytics client: FB Ads, Google Ads, LSA, GHL Forms, GHL Calls, GSC, Bing, GA, LLM. Pass a `platform` to return just one block (recommended — the full report is large). Resolve magnetClientId via search_analytics_clients first.",
    {
      magnetClientId: z.number().describe("Magnet client ID (from search_analytics_clients)"),
      platform: z
        .enum(["fbAds", "googleAds", "lsa", "ghlForms", "ghlCalls", "gsc", "bing", "ga", "llm"])
        .optional()
        .describe("Return only this platform's block. Omit to return all platforms (large)."),
      window: z.enum(["7d", "30d", "mtd"]).optional().describe("Time window (default 30d). Ignored if start+end are given."),
      start: z.string().optional().describe("Custom range start, YYYY-MM-DD (requires end)"),
      end: z.string().optional().describe("Custom range end, YYYY-MM-DD (requires start)"),
    },
    async ({ magnetClientId, platform, window, start, end }) => {
      if (!isMagnetConfigured()) return err("Analytics (magnet) database is not configured on this server");
      const all = await listMagnetClients();
      const client = all.find((c) => c.id === magnetClientId);
      if (!client) return err(`Analytics client #${magnetClientId} not found`);

      const businessName = client.business_name ?? client.client_name ?? `Client ${client.id}`;
      const { range, label } = resolveAnalyticsWindow(window, start, end);
      const detailed = await computeDetailedAnalytics([client], range, businessName);

      const base = { magnetClientId: client.id, businessName, windowLabel: label };
      if (platform) {
        return ok({ ...base, platform, totals: detailed.totals, [platform]: detailed[platform] });
      }
      return ok({ ...base, detailed });
    }
  );

  // ── send_whatsapp_message ────────────────────────────────────────────────
  server.tool(
    "send_whatsapp_message",
    "Send a text message to a client's linked WhatsApp group. Provide either clientId (from the Agents module) OR projectId; both accepted, but must resolve to the same group. Body supports @<phone> mentions. Rate-limited to 3 sends/min and 20 sends/hour per client. Returns the message row id on success.",
    {
      clientId: z
        .string()
        .optional()
        .describe(
          "Client ID from the Agents module (either this or projectId required)"
        ),
      projectId: z
        .string()
        .optional()
        .describe("Project ID (either this or clientId required)"),
      body: z
        .string()
        .min(1)
        .max(4000)
        .describe(
          "Message body (1..4000 chars). Supports @<phone> mentions."
        ),
      mentions: z
        .array(z.string())
        .optional()
        .describe("Optional explicit list of phone numbers to mention"),
    },
    async (input) => {
      if (!apiKey) return err("Unauthorized");
      const result = await sendViaAgentKey({
        apiKey,
        clientId: input.clientId,
        projectId: input.projectId,
        body: input.body,
        mentions: input.mentions,
      });
      if (result.ok) return ok(result);
      return err(result.error);
    }
  );

  // ── list_clients_with_whatsapp ───────────────────────────────────────────
  server.tool(
    "list_clients_with_whatsapp",
    "List all clients whose linked project has a WhatsApp group configured. Use this to translate a client name into the ID needed for send_whatsapp_message.",
    {},
    async () => {
      if (!apiKey) return err("Unauthorized");
      const clients = await listClientsWithWhatsapp();
      return ok(clients);
    }
  );

  // ── read_whatsapp_messages ───────────────────────────────────────────────
  server.tool(
    "read_whatsapp_messages",
    "Read messages from a client's linked WhatsApp group (MagnetOS's own log of the group: client messages plus the team's sends). Provide clientId OR projectId (same rules as send_whatsapp_message). Returns the newest `limit` messages matching the filters, oldest first, with sender, text, media info and any task created from the message. Page back by passing the returned nextBefore as `before`. Read-only.",
    {
      clientId: z.string().optional().describe("Client ID from list_clients_with_whatsapp (either this or projectId required)"),
      projectId: z.string().optional().describe("Project ID (either this or clientId required)"),
      since: z.string().optional().describe("Only messages at or after this ISO date/datetime, e.g. 2026-10-01"),
      before: z.string().optional().describe("Only messages before this ISO datetime (use nextBefore to page)"),
      search: z.string().max(200).optional().describe("Case-insensitive text to look for in the message"),
      limit: z.number().int().min(1).max(200).optional().describe("Max messages to return (default 50, max 200)"),
    },
    async (input) => {
      if (!apiKey) return err("Unauthorized");
      const result = await readViaAgentKey(input);
      if (result.ok) return ok(result);
      return err(result.error);
    }
  );

  // ── serp_search ────────────────────────────────────────────────────────────
  server.tool(
    "serp_search",
    "Run a Google SERP query via the configured provider (default MCP Scraper). Returns organic results (position, title, url, domain, snippet). Use for site:reddit.com / site:facebook.com/groups recommendation-ask scans.",
    {
      query: z.string().describe("Full SERP query string"),
      provider: z.string().optional().describe("Override provider key (default = admin setting)"),
      gl: z.string().optional().describe("Geo country code, default 'us'"),
    },
    async ({ query, provider, gl }) => {
      try {
        const results = await serpSearch(query, { provider, gl });
        return ok(results);
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  // ── list_forum_mentions ─────────────────────────────────────────────────────
  server.tool(
    "list_forum_mentions",
    "Return already-seen forum thread URLs for a client (for dedup) plus a services/city hint. Call this BEFORE logging anything.",
    { clientAccountId: z.string().describe("ClientAccount id") },
    async ({ clientAccountId }) => {
      try {
        return ok(await listForumMentions(clientAccountId));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  // ── log_forum_mention ───────────────────────────────────────────────────────
  server.tool(
    "log_forum_mention",
    "Persist ONE new forum recommendation-ask thread for a client (dedup by unique constraint; returns isNew) and mirror it to the client's Forum Mentions sheet. Never log a URL already returned by list_forum_mentions.",
    {
      clientAccountId: z.string(),
      platform: z.enum(["REDDIT", "FACEBOOK_GROUP"]),
      threadUrl: z.string(),
      snippet: z.string(),
      service: z.string().optional(),
      city: z.string().optional(),
      query: z.string().optional(),
    },
    async (args) => {
      try {
        return ok(await logForumMention(args));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  // ── get_client_account ───────────────────────────────────────────────────────
  server.tool(
    "get_client_account",
    "Resolve a ClientAccount id to its business name, website URL, linked projectId, and Google Drive link. Use at the start of a per-client automation run to get the site URL + project to work on.",
    { clientAccountId: z.string().describe("ClientAccount id (injected by the automation fan-out)") },
    async ({ clientAccountId }) => {
      try {
        return ok(await getClientAccountForAutomation(clientAccountId));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  // ── update_client_details ────────────────────────────────────────────────────
  server.tool(
    "update_client_details",
    "Update a client's contact details on their client record (ClientAccount): contact name, email, phone, address, service area, website, Google Drive link. Only the fields you pass change; pass null to clear one. Syncs to the analytics warehouse and the project's Client Details tab. Find the clientAccountId via search_projects or get_project.",
    {
      clientAccountId: z.string().describe("ClientAccount id (from search_projects / get_project)"),
      contactName: z.string().max(255).nullable().optional(),
      contactEmail: z.string().email().max(320).nullable().optional(),
      phone: z.string().max(64).nullable().optional(),
      address: z.string().max(1024).nullable().optional(),
      serviceArea: z.string().max(1024).nullable().optional(),
      website: z.string().max(2048).nullable().optional(),
      clientDrive: z.string().max(1024).nullable().optional().describe("Client's Google Drive folder link"),
    },
    async ({ clientAccountId, ...fields }) => {
      const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
      if (Object.keys(patch).length === 0) return err("Pass at least one field to update");
      const exists = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { id: true } });
      if (!exists) return err("Client account not found");
      try {
        const updated = await applyClientAccountPatch(clientAccountId, patch);
        console.info(`[MCP] update_client_details ${clientAccountId} by key ${apiKey?.id ?? "?"}: ${Object.keys(patch).join(", ")}`);
        return ok({
          clientAccountId: updated.id,
          businessName: updated.businessName,
          contactName: updated.contactName,
          contactEmail: updated.contactEmail,
          phone: updated.phone,
          address: updated.address,
          serviceArea: updated.serviceArea,
          website: updated.website,
          clientDrive: updated.clientDrive,
          updated: Object.keys(patch),
        });
      } catch (e) {
        console.error("[MCP] update_client_details error:", e);
        return err("Failed to update client details");
      }
    }
  );

  // ── set_project_status ───────────────────────────────────────────────────────
  server.tool(
    "set_project_status",
    "Change a project's status (same as the status dropdown on Projects). Use CANCELED to cancel a project; set it back to IN_PROGRESS (or another status) to restore it. COMPLETED stamps the end date; any other status clears it. Only the status changes — tasks, client links and the client record are untouched. Confirm the project with the user before cancelling. Find the projectId via search_projects.",
    {
      projectId: z.string().describe("Project id (from search_projects / get_project)"),
      status: z.enum(PROJECT_STATUSES),
    },
    async ({ projectId, status }) => {
      const exists = await prisma.project.findUnique({ where: { id: projectId }, select: { status: true } });
      if (!exists) return err("Project not found");
      try {
        const updated = await setProjectStatus(projectId, status);
        console.info(
          `[MCP] set_project_status ${projectId} ${exists.status} → ${status} by ${apiKey?.createdBy.name ?? apiKey?.id ?? "?"}`
        );
        return ok({ ...updated, previousStatus: exists.status });
      } catch (e) {
        console.error("[MCP] set_project_status error:", e);
        return err("Failed to update project status");
      }
    }
  );

  // ── get_client_ai_context ────────────────────────────────────────────────────
  server.tool(
    "get_client_ai_context",
    "Read a client's AI Context (the Client Brain on Project Management → Clients): the 9 fixed sections (businessSnapshot, voiceTone, services, audience, dosDonts, differentiators, competitors, reportingPrefs, keyLinks), custom sections, imported text, and updatedAt. This context is injected into every Claude Code automation run for the client. Credentials are never returned. Find the clientAccountId via search_projects or get_project.",
    { clientAccountId: z.string().describe("ClientAccount id (from search_projects / get_project)") },
    async ({ clientAccountId }) => {
      try {
        return ok(await readClientAiContext(clientAccountId));
      } catch (e) {
        if (e instanceof BrainApiError) return err(e.message);
        console.error("[MCP] get_client_ai_context error:", e);
        return err("Failed to read AI context");
      }
    }
  );

  // ── update_client_ai_context ─────────────────────────────────────────────────
  server.tool(
    "update_client_ai_context",
    "Update a client's AI Context (Client Brain) one section at a time. Each edit targets a fixed section key (e.g. voiceTone) or label (e.g. \"Voice & tone\"), or a custom section label (a new label creates a custom section). mode \"append\" adds to the end of the section (prefer this for new facts); \"replace\" overwrites it (empty content clears it). Max 8000 chars per section. Credentials and imported text can't be changed. Call get_client_ai_context first and pass its updatedAt as expectedUpdatedAt so you never overwrite a teammate's newer edit.",
    {
      clientAccountId: z.string().describe("ClientAccount id (from search_projects / get_project)"),
      edits: z
        .array(
          z.object({
            section: z.string().min(1).describe("Section key, fixed label, or custom section label"),
            mode: z.enum(["replace", "append"]),
            content: z.string().max(SECTION_MAX_CHARS),
          })
        )
        .min(1)
        .max(20),
      expectedUpdatedAt: z
        .string()
        .optional()
        .describe("updatedAt from get_client_ai_context (\"\" if it was null). Rejects the write if the context changed since."),
    },
    async ({ clientAccountId, edits, expectedUpdatedAt }) => {
      try {
        const result = await updateClientAiContextSections(clientAccountId, edits, { expectedUpdatedAt });
        console.info(
          `[MCP] update_client_ai_context ${clientAccountId} by ${apiKey?.createdBy.name ?? apiKey?.id ?? "?"}: ${edits.map((e) => `${e.mode}:${e.section}`).join(", ")}`
        );
        return ok(result);
      } catch (e) {
        if (e instanceof BrainApiError) return err(e.message);
        console.error("[MCP] update_client_ai_context error:", e);
        return err("Failed to update AI context");
      }
    }
  );

  // ── get_site_health ──────────────────────────────────────────────────────────
  server.tool(
    "get_site_health",
    "Fetch PageSpeed Insights / Core Web Vitals for a URL (Lighthouse performance score, CrUX field data, top opportunities). strategy = mobile | desktop. Returns { configured: false } when the site URL is blank or PAGESPEED_API_KEY is unset.",
    {
      url: z.string().describe("Public site URL to measure"),
      strategy: z.enum(["mobile", "desktop"]).optional().describe("Default 'mobile'"),
    },
    async ({ url, strategy }) => {
      try {
        return ok(await runSiteHealthCheck(url, strategy ?? "mobile"));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  // ── GHL (HighLevel) sub-account tools ─────────────────────────────────────
  // Read-only surface, each takes an explicit locationId → per-location OAuth
  // token via crmFetch. See src/lib/crm/mcp-tools.ts.
  registerGhlTools(server);

  // ── Agencies ──────────────────────────────────────────────────────────────
  // list_agencies + create_client_project. A client project must name its
  // agency; see src/lib/projects/provision.ts.
  registerAgencyTools(server, apiKey);

  // ── Photo Optimization automation ─────────────────────────────────────────
  // The sidecar agent judges photos; MagnetOS does all file work + publishing.
  // See src/lib/photos/mcp-tools.ts.
  registerPhotoTools(server);

  // ── SEO Autopilot ─────────────────────────────────────────────────────────
  // MagnetOS detects fixes from GSC; the sidecar agent drafts them; MagnetOS
  // validates and queues them. See src/lib/seo-autopilot/mcp-tools.ts.
  registerSeoFixTools(server);

  // ── Blog & Social automation ──────────────────────────────────────────────
  // The sidecar agent writes; MagnetOS validates, stores and publishes.
  // See src/lib/blog/mcp-tools.ts.
  registerBlogTools(server, apiKey);

  // ── Vault (client credentials) ────────────────────────────────────────────
  // Write-only: store/update a client's logins per project. No reveal tool, so
  // the "never return a password on an agent path" guarantee holds.
  // See src/lib/vault/mcp-tools.ts.
  registerVaultTools(server, apiKey);

  return server;
}

// ─── Route handlers ──────────────────────────────────────────────────────────

/**
 * Auth check that accepts either:
 *  - Authorization: Bearer <key>  header  (Claude Desktop / Claude Code)
 *  - ?api_key=<key>               query   (Claude.ai connector UI — no custom header support)
 */
async function validateMcpAuth(request: Request): Promise<boolean> {
  // 1. Try standard Bearer header first
  if (await validateApiKey(request)) return true;

  // 2. Fall back to ?api_key= query param
  const url = new URL(request.url);
  const queryKey = url.searchParams.get("api_key");
  if (!queryKey) return false;

  // Synthesise a fake Request with the key in the header so validateApiKey can reuse its logic
  const fakeRequest = new Request(request.url, {
    headers: { authorization: `Bearer ${queryKey}` },
  });
  return validateApiKey(fakeRequest);
}

/**
 * Same accepts-either-header-or-query pattern as validateMcpAuth, but
 * returns the resolved API key details (id + creator) so tools that
 * need attribution or rate limiting can read them.
 */
async function resolveMcpAuth(request: Request): Promise<ApiKeyDetails | null> {
  const direct = await validateApiKeyDetails(request);
  if (direct) return direct;

  const url = new URL(request.url);
  const queryKey = url.searchParams.get("api_key");
  if (!queryKey) return null;

  const fakeRequest = new Request(request.url, {
    headers: { authorization: `Bearer ${queryKey}` },
  });
  return validateApiKeyDetails(fakeRequest);
}

export async function POST(request: Request) {
  const apiKey = await resolveMcpAuth(request);
  if (!apiKey) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const server = await buildServer(apiKey);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return response;
  } catch (e) {
    console.error("[MCP] POST error:", e);
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null },
      { status: 500 }
    );
  } finally {
    await server.close().catch(() => {});
  }
}

export async function GET(request: Request) {
  const apiKey = await resolveMcpAuth(request);
  if (!apiKey) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const server = await buildServer(apiKey);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return response;
  } catch (e) {
    console.error("[MCP] GET error:", e);
    return new Response("Internal server error", { status: 500 });
  } finally {
    await server.close().catch(() => {});
  }
}
