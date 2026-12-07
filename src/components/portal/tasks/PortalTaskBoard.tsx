"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { Calendar, Link2, MessageSquare, Plus } from "lucide-react";
import { KanbanBoard } from "@/components/board/kanban-board";
import { AddTaskForm } from "@/components/board/add-task-form";
import { AddColumnInline, ColumnEditMenu } from "@/components/board/column-edit-menu";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useBoardStore } from "@/stores/board-store";
import type { AgencyBoard } from "@/lib/agency-tasks/board";
import { movePortalTask } from "@/actions/portal-tasks";
import { PortalTaskSheet } from "./PortalTaskSheet";
import { portalBoardActions, reportResult } from "./portal-board-actions";
import { toColumnsWithTasks, type PortalPeople } from "./portal-board-model";

function PhoneColumn({
  column,
  columns,
  actions,
  onMove,
  readOnly,
}: {
  column: ReturnType<typeof toColumnsWithTasks>[number];
  columns: ReturnType<typeof toColumnsWithTasks>;
  actions: ReturnType<typeof portalBoardActions>;
  onMove: (taskId: string, columnId: string) => void;
  readOnly: boolean;
}) {
  const open = useBoardStore((s) => s.openTaskModal);
  const [adding, setAdding] = useState(false);
  return (
    <section className="rounded-2xl border border-border/60 bg-card p-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: column.color }} />
          {column.name} <span className="font-normal text-muted-foreground">{column.tasks.length}</span>
        </h3>
        <div className="flex items-center">
          {!readOnly && (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-sm font-medium text-primary hover:bg-muted"
            >
              <Plus className="h-4 w-4" />
              Add task
            </button>
          )}
          {actions.columnEdit && (
            <ColumnEditMenu
              column={{
                id: column.id,
                name: column.name,
                color: column.color,
                isDone: column.isDone,
                taskCount: column.tasks.length,
              }}
              order={columns.map((c) => c.id)}
              edit={actions.columnEdit}
            />
          )}
        </div>
      </div>
      {adding && <AddTaskForm projectId={column.projectId} subprojectId={column.subprojectId} columnId={column.id} onClose={() => setAdding(false)} actions={actions} />}
      <ul className="space-y-2">
        {column.tasks.map((t) => (
          <li key={t.id} className="rounded-xl border border-border/60 bg-background p-3">
            <button type="button" onClick={() => open(t.id)} className="block min-h-[44px] w-full text-left">
              <span className="block font-medium text-foreground">{t.title}</span>
              <span className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                {t.dueDate && (
                  <span className="flex items-center gap-1">
                    <Calendar className="h-3 w-3" />
                    {format(new Date(t.dueDate), "MMM d")}
                  </span>
                )}
                {(t._count?.comments ?? 0) > 0 && (
                  <span className="flex items-center gap-1">
                    <MessageSquare className="h-3 w-3" />
                    {t._count?.comments}
                  </span>
                )}
                {(t.links?.length ?? 0) > 0 && (
                  <span className="flex items-center gap-1">
                    <Link2 className="h-3 w-3" />
                    {t.links?.length}
                  </span>
                )}
                <span className="flex -space-x-1.5">
                  {t.assignees.slice(0, 3).map((a) => (
                    <UserAvatar key={a.id} id={a.id} name={a.name} image={a.image} className="h-6 w-6 ring-2 ring-background" />
                  ))}
                </span>
              </span>
            </button>
            {!readOnly && <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              Move to
              <select
                aria-label={`Move ${t.title} to`}
                value={column.id}
                onChange={(e) => onMove(t.id, e.target.value)}
                className="min-h-[44px] flex-1 rounded-lg border border-border bg-background px-2 text-sm text-foreground"
              >
                {columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>}
          </li>
        ))}
        {column.tasks.length === 0 && !adding && <li className="px-1 py-2 text-sm text-muted-foreground">Nothing here yet.</li>}
      </ul>
    </section>
  );
}

export function PortalTaskBoard({
  clientId,
  board,
  people,
  subprojectId = null,
  editColumns = false,
  readOnly = false,
  className = "mt-8",
}: {
  clientId: string;
  board: AgencyBoard;
  people: PortalPeople;
  /** The sub-project on show; null for the virtual one (today's three virtual columns, no column editing). */
  subprojectId?: string | null;
  /** Column add, rename, Done, reorder and delete. */
  editColumns?: boolean;
  /** Preview: no edit controls (the server refuses writes anyway). */
  readOnly?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const refresh = () => startTransition(() => router.refresh());
  const actions = useMemo(
    () => portalBoardActions(clientId, () => router.refresh(), { subprojectId, editColumns: editColumns && !readOnly }),
    [clientId, router, subprojectId, editColumns, readOnly],
  );
  const columns = useMemo(() => toColumnsWithTasks(board, people), [board, people]);

  const onMove = async (taskId: string, columnId: string) => {
    const target = columns.find((c) => c.id === columnId);
    const res = await movePortalTask(taskId, columnId, target ? target.tasks.length : 0);
    reportResult(res);
    refresh();
  };

  return (
    <div className={className}>
      {/* Desktop: the board scrolls sideways inside itself, never the page. */}
      <div className="hidden md:block">
        <div className="h-[calc(100vh-20rem)] min-h-[26rem] overflow-x-auto overflow-y-hidden rounded-2xl border border-border/60 bg-card/40">
          <KanbanBoard
            initialColumns={columns}
            projectId={board.projectId ?? ""}
            subprojectId={board.subprojectId ?? ""}
            actions={actions}
            readOnly={readOnly}
          />
        </div>
      </div>
      {/* Phone: a list grouped by column. */}
      <div className="space-y-4 md:hidden">
        {columns.map((c) => (
          <PhoneColumn key={c.id} column={c} columns={columns} actions={actions} onMove={onMove} readOnly={readOnly} />
        ))}
        {actions.columnEdit && <AddColumnInline onCreate={actions.columnEdit.create} className="w-full" />}
      </div>
      <PortalTaskSheet onChanged={refresh} readOnly={readOnly} />
    </div>
  );
}
