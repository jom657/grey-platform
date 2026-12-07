// Pure helpers for the portal task board (no React, no server actions).
import type { AgencyBoard } from "@/lib/agency-tasks/board";
import type { Person } from "@/lib/agency-tasks/people";
import type { ColumnWithTasks, TaskWithDetails } from "@/types";

export { editedText } from "@/components/board/board-model";

/**
 * The description patch to send on blur, or null to send nothing. The description is shown through
 * sanitizeHouseName, so it is only sent once the user has typed in it (and it differs from the last
 * saved value); clearing it sends null.
 */
export function descriptionPatch(input: { value: string; saved: string; edited: boolean }): { description: string | null } | null {
  const { value, saved, edited } = input;
  if (!edited || value === saved) return null;
  return { description: value.trim() ? value : null };
}

export type PortalPerson = Person & { fromAgency: boolean };
export type PortalPeople = Record<string, PortalPerson[]>;

/** The agency board in the shape the shared Kanban components take (team-only fields left empty). */
export function toColumnsWithTasks(board: AgencyBoard, people: PortalPeople): ColumnWithTasks[] {
  const projectId = board.projectId ?? "";
  const subprojectId = board.subprojectId ?? "";
  const now = new Date(0);
  return board.columns.map((col) => ({
    id: col.id,
    name: col.name,
    position: col.position,
    color: col.color,
    isDone: col.isDone,
    projectId,
    subprojectId,
    tasks: col.tasks.map(
      (t): TaskWithDetails => ({
        id: t.id,
        title: t.title,
        description: t.description,
        position: t.position,
        priority: t.priority,
        dueDate: t.dueDate,
        columnId: t.columnId,
        projectId,
        subprojectId,
        creatorId: "",
        createdAt: now,
        updatedAt: now,
        assignees: (people[t.id] ?? []).map((p) => ({ id: p.id, name: p.name, email: "", image: p.image })),
        departments: [],
        creator: { id: "", name: null, email: "", image: null },
        subtasks: [],
        comments: [],
        links: Array.from({ length: t.linkCount }, (_, i) => ({ id: `${t.id}:link:${i}`, url: "", title: null, position: i })),
        _count: { comments: t.commentCount, subtasks: 0, attachments: 0 },
      }),
    ),
  }));
}

/** Only agency users go to setPortalTaskAssignees; team users on the task are kept by the server. */
export function agencyAssigneeIds(assignees: PortalPerson[]): string[] {
  return assignees.filter((a) => a.fromAgency).map((a) => a.id);
}

export function toggleAgencyAssignee(current: string[], id: string): string[] {
  return current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
}

function countOf(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** "Has 2 attachments and 3 subtasks" for team-side extras; null when the task has neither. */
export function extrasLine(extras: { attachments: number; subtasks: number }): string | null {
  const parts: string[] = [];
  if (extras.attachments > 0) parts.push(countOf(extras.attachments, "attachment"));
  if (extras.subtasks > 0) parts.push(countOf(extras.subtasks, "subtask"));
  return parts.length ? `Has ${parts.join(" and ")}` : null;
}
