import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DndContext } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import type { ColumnWithTasks } from "@/types";

jest.mock("@/actions/tasks", () => ({ createTask: jest.fn(), moveTask: jest.fn() }));
jest.mock("@/actions/columns", () => ({
  reorderColumns: jest.fn(),
  deleteColumn: jest.fn(),
  setColumnDone: jest.fn(),
  createColumn: jest.fn(),
}));

import * as teamTasks from "@/actions/tasks";
import { KanbanBoard } from "../kanban-board";
import { BoardColumn } from "../board-column";
import { TaskCard } from "../task-card";
import { submitNewTask } from "../add-task-form";
import { teamBoardActions, type BoardActions } from "../board-actions";

const portalActions: BoardActions = {
  createTask: jest.fn(async () => ({})),
  moveTask: jest.fn(async () => ({})),
  teamExtras: false,
};

const task = {
  id: "t1",
  title: "Write the thing",
  description: null,
  priority: "MEDIUM",
  dueDate: null,
  createdAt: new Date(),
  subtasks: [],
  comments: [],
  assignees: [],
  departments: [{ id: "d1", name: "SEO-DEPT-CHIP" }],
  _count: { attachments: 0 },
};
const column = {
  id: "c1",
  name: "To do",
  color: "#000000",
  isDone: false,
  tasks: [task],
} as unknown as ColumnWithTasks;

function renderColumn(actions?: BoardActions) {
  return renderToStaticMarkup(
    h(DndContext, { id: "test" },
      h(SortableContext, { items: ["c1"], children: h(BoardColumn, { column, projectId: "p", subprojectId: "s", actions }) }))
  );
}

describe("board actions prop", () => {
  it("portal actions: no add column, column menu, selection checkbox or department chip", () => {
    const board = renderToStaticMarkup(
      h(KanbanBoard, { initialColumns: [column], projectId: "p", subprojectId: "s", actions: portalActions })
    );
    expect(board).not.toContain("Add Column");

    const html = renderColumn(portalActions);
    expect(html).toContain("Write the thing");
    expect(html).not.toContain("Column menu");
    expect(html).not.toContain("Select task");
    expect(html).not.toContain("SEO-DEPT-CHIP");
    expect(html).not.toContain("Delete Column");
  });

  it("team default: add column, column menu, selection checkbox and department chip", () => {
    const board = renderToStaticMarkup(
      h(KanbanBoard, { initialColumns: [column], projectId: "p", subprojectId: "s" })
    );
    expect(board).toContain("Add Column");

    const html = renderColumn();
    expect(html).toContain("Column menu");
    expect(html).toContain("Select task");
    expect(html).toContain("SEO-DEPT-CHIP");
  });

  it("task card hides extras with portal actions", () => {
    const html = renderToStaticMarkup(
      h(DndContext, { id: "t" },
        h(SortableContext, { items: ["t1"], children: h(TaskCard, { task: task as never, actions: portalActions }) }))
    );
    expect(html).not.toContain("Select task");
    expect(html).not.toContain("SEO-DEPT-CHIP");
  });

  it("submitNewTask calls the passed createTask, not the team action", async () => {
    const res = await submitNewTask(portalActions, "p", "s", "c1", "Hello");
    expect(res).toEqual({});
    expect(portalActions.createTask).toHaveBeenCalledTimes(1);
    const [p, s, c, fd] = (portalActions.createTask as jest.Mock).mock.calls[0];
    expect([p, s, c]).toEqual(["p", "s", "c1"]);
    expect((fd as FormData).get("title")).toBe("Hello");
    expect(teamTasks.createTask).not.toHaveBeenCalled();
  });

  it("team actions expose columns and extras", () => {
    expect(teamBoardActions.teamExtras).toBe(true);
    expect(teamBoardActions.columns).toBeDefined();
  });
});
