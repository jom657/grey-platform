"use client";

import Link from "next/link";
import { formatDistanceToNow, format, isToday, isYesterday } from "date-fns";
import { Activity } from "lucide-react";
import { UserAvatar } from "@/components/shared/user-avatar";
import type { ActivityEntry } from "@/actions/activity";

// ── Activity description renderer ─────────────────────────────────────────
function describeActivity(
  type: string,
  meta: Record<string, unknown> | null
): { prefix: string; main: string; suffix?: string } {
  const t = (key: string) => (meta?.[key] as string) ?? "";

  switch (type) {
    case "TASK_CREATED":
      return { prefix: "created task", main: t("taskTitle"), suffix: `in ${t("columnName")}` };
    case "TASK_MOVED":
      return { prefix: "moved", main: t("taskTitle"), suffix: `from ${t("fromColumn")} → ${t("toColumn")}` };
    case "TASK_DELETED":
      return { prefix: "deleted task", main: t("taskTitle") };
    case "TASK_TITLE_UPDATED":
      return { prefix: "renamed", main: t("oldTitle"), suffix: `to "${t("taskTitle")}"` };
    case "TASK_PRIORITY_UPDATED":
      return { prefix: "changed priority of", main: t("taskTitle"), suffix: `${t("from")} → ${t("to")}` };
    case "TASK_DUE_DATE_UPDATED": {
      const to = t("to");
      const suffix = to
        ? `due ${format(new Date(to), "MMM d, yyyy")}`
        : "removed due date";
      return { prefix: "updated due date of", main: t("taskTitle"), suffix };
    }
    case "TASK_ASSIGNEE_UPDATED": {
      const added   = (meta?.added   as string[] | undefined) ?? [];
      const removed = (meta?.removed as string[] | undefined) ?? [];
      const parts: string[] = [];
      if (added.length)   parts.push(`added ${added.join(", ")}`);
      if (removed.length) parts.push(`removed ${removed.join(", ")}`);
      return { prefix: "updated assignees on", main: t("taskTitle"), suffix: parts.join("; ") };
    }
    case "TASK_DESCRIPTION_UPDATED":
      return { prefix: "updated description of", main: t("taskTitle") };
    case "SUBTASK_ADDED":
      return { prefix: "added subtask", main: t("subtaskTitle"), suffix: `to "${t("taskTitle")}"` };
    case "SUBTASK_COMPLETED":
      return { prefix: "completed subtask", main: t("subtaskTitle"), suffix: `in "${t("taskTitle")}"` };
    case "SUBTASK_UNCOMPLETED":
      return { prefix: "unchecked subtask", main: t("subtaskTitle"), suffix: `in "${t("taskTitle")}"` };
    case "COMMENT_ADDED":
      return { prefix: "commented on", main: t("taskTitle") };
    case "ATTACHMENT_UPLOADED":
      return { prefix: "uploaded", main: t("filename"), suffix: `to "${t("taskTitle")}"` };
    case "ATTACHMENT_DELETED":
      return { prefix: "removed", main: t("filename"), suffix: `from "${t("taskTitle")}"` };
    case "MEMBER_ADDED":
      return { prefix: "added", main: t("memberName"), suffix: "to the project" };
    case "BOARD_CREATED":
      return { prefix: "created board", main: t("boardName") };
    default:
      return { prefix: type.toLowerCase().replace(/_/g, " "), main: "" };
  }
}

// ── Date group label ───────────────────────────────────────────────────────
function groupLabel(date: Date): string {
  if (isToday(date))     return "Today";
  if (isYesterday(date)) return "Yesterday";
  return format(date, "MMMM d, yyyy");
}

// ── Single activity row ────────────────────────────────────────────────────
function ActivityRow({
  entry,
  projectId,
}: {
  entry: ActivityEntry;
  projectId: string;
}) {
  const { prefix, main, suffix } = describeActivity(entry.type, entry.metadata);
  const actorName = entry.user.name ?? "Unknown";
  const timeAgo   = formatDistanceToNow(new Date(entry.createdAt), { addSuffix: true });

  const content = (
    <div className="flex items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-muted/50 transition-colors group">
      <UserAvatar
        name={entry.user.name}
        image={entry.user.image}
        className="h-7 w-7 flex-shrink-0 mt-0.5 text-[10px]"
      />
      <div className="flex-1 min-w-0">
        <p className="text-sm leading-snug">
          <span className="font-semibold">{actorName}</span>
          {" "}
          <span className="text-muted-foreground">{prefix}</span>
          {main && (
            <>
              {" "}
              <span className="font-medium text-foreground">{main}</span>
            </>
          )}
          {suffix && (
            <>
              {" "}
              <span className="text-muted-foreground">{suffix}</span>
            </>
          )}
        </p>
        <p className="text-xs text-muted-foreground mt-0.5">{timeAgo}</p>
      </div>
    </div>
  );

  if (entry.taskId) {
    return (
      <Link href={`/projects/${projectId}`} className="block">
        {content}
      </Link>
    );
  }
  return content;
}

// ── Main exported component ────────────────────────────────────────────────
export function ActivityFeed({
  entries,
  projectId,
}: {
  entries: ActivityEntry[];
  projectId: string;
}) {
  if (entries.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-3">
        <Activity className="h-10 w-10 opacity-30" />
        <p className="text-sm">No activity yet</p>
      </div>
    );
  }

  // Group by date label
  const groups: { label: string; entries: ActivityEntry[] }[] = [];
  let currentLabel = "";

  for (const entry of entries) {
    const label = groupLabel(new Date(entry.createdAt));
    if (label !== currentLabel) {
      currentLabel = label;
      groups.push({ label, entries: [] });
    }
    groups[groups.length - 1].entries.push(entry);
  }

  return (
    <div className="space-y-6 p-4">
      {groups.map((group) => (
        <div key={group.label}>
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide px-3 mb-1">
            {group.label}
          </p>
          <div className="space-y-0.5">
            {group.entries.map((entry) => (
              <ActivityRow key={entry.id} entry={entry} projectId={projectId} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
