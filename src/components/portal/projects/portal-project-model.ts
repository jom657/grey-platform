// Pure helpers for the portal project page (no React, no server actions).
import type { AgencyBoard } from "@/lib/agency-tasks/board";

export type SubprojectKind = "client-requests" | "email-tasks" | "meeting-notes" | null;
export type ProjectTab = { id: string; name: string; position: number; showOnReport: boolean; system: SubprojectKind };

/** The id of the stand-in sub-project shown before the client has a project. */
export const VIRTUAL_ID = "virtual";

export function isVirtual(id: string): boolean {
  return id === VIRTUAL_ID;
}

/** Tabs in position order (ties keep the server's order). */
export function sortTabs<T extends { position: number }>(tabs: T[]): T[] {
  return tabs.map((t, i) => ({ t, i })).sort((a, b) => a.t.position - b.t.position || a.i - b.i).map((x) => x.t);
}

export function tabHref(clientId: string, subprojectId: string): string {
  return `/portal/projects/${encodeURIComponent(clientId)}?sp=${encodeURIComponent(subprojectId)}`;
}

/** Built-in sub-projects (client requests, email tasks, meeting notes) can't be deleted. */
export function canDeleteSubproject(system: SubprojectKind): boolean {
  return !system;
}

const SYSTEM_REASON: Record<Exclude<SubprojectKind, null>, string> = {
  "client-requests": "Used by client requests, so it can't be deleted",
  "email-tasks": "Used by email tasks, so it can't be deleted",
  "meeting-notes": "Used by meeting notes, so it can't be deleted",
};

/** Why Delete is missing from a built-in sub-project's menu (null for a normal one). */
export function systemReason(system: SubprojectKind): string | null {
  return system ? SYSTEM_REASON[system] : null;
}

export type SubprojectMenuKey = "rename" | "report" | "left" | "right" | "delete";
export type SubprojectMenuItem = { key: SubprojectMenuKey; label: string; disabled: boolean };

/** The sub-project menu, in order. Delete is left out for a built-in sub-project. */
export function subprojectMenuItems(system: SubprojectKind, index: number, count: number): SubprojectMenuItem[] {
  const items: SubprojectMenuItem[] = [
    { key: "rename", label: "Rename", disabled: false },
    { key: "report", label: "Show on client report", disabled: false },
    { key: "left", label: "Move left", disabled: index <= 0 },
    { key: "right", label: "Move right", disabled: index >= count - 1 },
  ];
  if (canDeleteSubproject(system)) items.push({ key: "delete", label: "Delete", disabled: false });
  return items;
}

/** The ids with `id` moved one place left or right; null when it can't move that way. */
export function moveId(ids: string[], id: string, dir: "left" | "right"): string[] | null {
  const i = ids.indexOf(id);
  const j = dir === "left" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Number of tasks on a loaded board. */
export function boardTaskCount(board: AgencyBoard): number {
  return board.columns.reduce((n, c) => n + c.tasks.length, 0);
}

/** The delete confirm. The task count is left out when it isn't known (a sub-project that isn't loaded). */
export function deleteSubprojectPrompt(name: string, taskCount?: number | null): string {
  if (taskCount === undefined || taskCount === null) return `Delete ${name}? This can't be undone.`;
  return `Delete ${name} and its ${taskCount} task${taskCount === 1 ? "" : "s"}? This can't be undone.`;
}
