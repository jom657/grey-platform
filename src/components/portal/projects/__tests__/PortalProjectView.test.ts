import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgencyBoard } from "@/lib/agency-tasks/board";

jest.mock("sonner", () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));
jest.mock("@/actions/portal-tasks", () => ({
  createPortalTask: jest.fn(),
  movePortalTask: jest.fn(),
  movePortalTaskToSubproject: jest.fn(),
  getPortalTask: jest.fn(),
  updatePortalTask: jest.fn(),
  deletePortalTask: jest.fn(),
  setPortalTaskAssignees: jest.fn(),
  addPortalTaskComment: jest.fn(),
  deletePortalTaskComment: jest.fn(),
  addPortalTaskLink: jest.fn(),
  removePortalTaskLink: jest.fn(),
  setPortalTaskOnReport: jest.fn(),
}));
jest.mock("@/actions/portal-projects", () => ({
  createPortalSubproject: jest.fn(),
  renamePortalSubproject: jest.fn(),
  deletePortalSubproject: jest.fn(),
  reorderPortalSubprojects: jest.fn(),
  setPortalSubprojectOnReport: jest.fn(),
  createPortalColumn: jest.fn(),
  updatePortalColumn: jest.fn(),
  deletePortalColumn: jest.fn(),
  setPortalColumnDone: jest.fn(),
  reorderPortalColumns: jest.fn(),
}));
jest.mock("@/actions/tasks", () => ({ createTask: jest.fn(), moveTask: jest.fn() }));
jest.mock("@/actions/columns", () => ({ reorderColumns: jest.fn(), deleteColumn: jest.fn(), setColumnDone: jest.fn(), createColumn: jest.fn() }));

import { PortalProjectView } from "../PortalProjectView";
import { SubprojectMenuPanel } from "../SubprojectMenu";
import { ColumnMenuPanel } from "@/components/board/column-edit-menu";
import { COLUMN_SWATCHES } from "@/components/board/board-model";
import {
  boardTaskCount,
  canDeleteSubproject,
  deleteSubprojectPrompt,
  moveId,
  sortTabs,
  subprojectMenuItems,
  systemReason,
  tabHref,
  type ProjectTab,
} from "../portal-project-model";

const subprojects: ProjectTab[] = [
  { id: "s2", name: "Website", position: 1, showOnReport: true, system: null },
  { id: "s1", name: "Agency tasks", position: 0, showOnReport: true, system: null },
  { id: "s3", name: "Client requests", position: 2, showOnReport: false, system: "client-requests" },
];

const board: AgencyBoard = {
  projectId: "p1",
  subprojectId: "s2",
  columns: [
    {
      id: "c1",
      name: "Backlog",
      position: 0,
      isDone: false,
      color: "#ef4444",
      tasks: [
        {
          id: "t1",
          title: "New home page",
          description: null,
          priority: "MEDIUM",
          dueDate: null,
          position: 0,
          columnId: "c1",
          completedAt: null,
          commentCount: 0,
          linkCount: 0,
          onReport: true,
        },
      ],
    },
    { id: "c2", name: "In review", position: 1, isDone: false, color: "#6366f1", tasks: [] },
    { id: "c3", name: "Shipped", position: 2, isDone: true, color: "#6366f1", tasks: [] },
  ],
};

const virtualBoard: AgencyBoard = {
  projectId: null,
  subprojectId: null,
  columns: [
    { id: "virtual:0", name: "To do", position: 0, isDone: false, color: "#6366f1", tasks: [] },
    { id: "virtual:1", name: "Doing", position: 1, isDone: false, color: "#6366f1", tasks: [] },
    { id: "virtual:2", name: "Done", position: 2, isDone: true, color: "#6366f1", tasks: [] },
  ],
};

function view(over: Partial<Parameters<typeof PortalProjectView>[0]> = {}) {
  return renderToStaticMarkup(
    h(PortalProjectView, {
      client: { id: "cl1", name: "Acme Plumbing" },
      project: { projectId: "p1", subprojects },
      selected: "s2",
      board,
      people: {},
      readOnly: false,
      ...over,
    }),
  );
}

describe("portal project model", () => {
  it("sorts tabs by position and builds ?sp= links", () => {
    expect(sortTabs(subprojects).map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
    expect(tabHref("cl1", "s2")).toBe("/portal/projects/cl1?sp=s2");
  });
  it("built-in sub-projects can't be deleted, with a reason", () => {
    expect(canDeleteSubproject(null)).toBe(true);
    expect(canDeleteSubproject("client-requests")).toBe(false);
    expect(systemReason("client-requests")).toBe("Used by client requests, so it can't be deleted");
    expect(systemReason(null)).toBeNull();
  });
  it("menu items: Rename, Show on client report, Move left/right, Delete (not for built-in)", () => {
    expect(subprojectMenuItems(null, 0, 3).map((i) => i.label)).toEqual(["Rename", "Show on client report", "Move left", "Move right", "Delete"]);
    expect(subprojectMenuItems("email-tasks", 1, 3).map((i) => i.key)).not.toContain("delete");
    const first = subprojectMenuItems(null, 0, 3);
    expect(first.find((i) => i.key === "left")?.disabled).toBe(true);
    expect(subprojectMenuItems(null, 2, 3).find((i) => i.key === "right")?.disabled).toBe(true);
  });
  it("moveId swaps neighbours and refuses the ends", () => {
    expect(moveId(["a", "b", "c"], "b", "left")).toEqual(["b", "a", "c"]);
    expect(moveId(["a", "b", "c"], "b", "right")).toEqual(["a", "c", "b"]);
    expect(moveId(["a", "b"], "a", "left")).toBeNull();
    expect(moveId(["a", "b"], "b", "right")).toBeNull();
  });
  it("delete prompt names the task count when known", () => {
    expect(boardTaskCount(board)).toBe(1);
    expect(deleteSubprojectPrompt("Website", 1)).toBe("Delete Website and its 1 task? This can't be undone.");
    expect(deleteSubprojectPrompt("Website", 4)).toBe("Delete Website and its 4 tasks? This can't be undone.");
    expect(deleteSubprojectPrompt("Website")).toBe("Delete Website? This can't be undone.");
  });
});

describe("PortalProjectView", () => {
  it("shows the client name and a back link to Projects", () => {
    const html = view();
    expect(html).toContain("Acme Plumbing");
    expect(html).toContain('href="/portal/projects"');
  });

  it("one tab per sub-project in position order, the selected one marked aria-current", () => {
    const html = view();
    const a = html.indexOf(">Agency tasks<");
    const b = html.indexOf(">Website<");
    const c = html.indexOf(">Client requests<");
    expect(a).toBeGreaterThan(-1);
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
    expect(html).toContain('href="/portal/projects/cl1?sp=s1"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/<a[^>]*href="\/portal\/projects\/cl1\?sp=s2"[^>]*aria-current="page"|<a[^>]*aria-current="page"[^>]*href="\/portal\/projects\/cl1\?sp=s2"/);
  });

  it("has a + Sub-project control and the selected sub-project's options", () => {
    const html = view();
    expect(html).toContain("Sub-project");
    expect(html).toMatch(/\+\s*Sub-project|Sub-project<\/button>/);
    expect(html).toContain('aria-label="Options for Website"');
  });

  it("renders the selected sub-project's columns, with column menus and Add column", () => {
    const html = view();
    for (const name of ["Backlog", "In review", "Shipped"]) expect(html).toContain(name);
    expect(html).toContain('aria-label="Options for column Backlog"');
    expect(html).toContain("Add column");
  });

  it("shows each column's colour on the board", () => {
    expect(view()).toContain("background-color:#ef4444");
  });

  it("virtual sub-project: no sub-project or column menus, but Add task and + Sub-project stay", () => {
    const html = view({ project: { projectId: null, subprojects: [{ id: "virtual", name: "Agency tasks", position: 0, showOnReport: true, system: null }] }, selected: "virtual", board: virtualBoard });
    expect(html).not.toContain("Options for");
    expect(html).not.toContain("Add column");
    expect(html).toContain("Add task");
    expect(html).toContain("Sub-project");
  });

  it("preview is read-only: no edit controls", () => {
    const html = view({ readOnly: true });
    expect(html).not.toContain("Options for");
    expect(html).not.toContain("Add column");
    expect(html).not.toContain("Add task");
    expect(html).not.toMatch(/\+\s*Sub-project/);
    expect(html).toContain("Preview is read-only");
  });

  it("nothing renders Magnet", () => {
    expect(view()).not.toMatch(/magnet/i);
  });
});

describe("SubprojectMenuPanel", () => {
  const noop = { onRename: jest.fn(), onToggleReport: jest.fn(), onMove: jest.fn(), onDelete: jest.fn() };
  it("shows Rename, a Show on client report switch, Move left/right and Delete", () => {
    const html = renderToStaticMarkup(h(SubprojectMenuPanel, { sub: subprojects[0], index: 1, count: 3, ...noop }));
    expect(html).toContain("Rename");
    expect(html).toContain("Show on client report");
    expect(html).toMatch(/role="switch"[^>]*aria-checked="true"/);
    expect(html).toContain("Move left");
    expect(html).toContain("Move right");
    expect(html).toContain("Delete");
    expect(html).toContain("min-h-[44px]");
  });
  it("a built-in sub-project has no Delete, and says why", () => {
    const html = renderToStaticMarkup(h(SubprojectMenuPanel, { sub: subprojects[2], index: 2, count: 3, ...noop }));
    expect(html).not.toContain(">Delete<");
    expect(html).toContain("Used by client requests, so it can&#x27;t be deleted");
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"/);
  });
});

/** The <button ...> tag whose label is `label`. */
function buttonTag(html: string, label: string): string {
  const seg = html.split("<button").find((b) => b.includes(`</svg>${label}</button>`) || b.includes(`>${label}</button>`));
  if (!seg) throw new Error(`no ${label} button`);
  return seg.slice(0, seg.indexOf(">"));
}

describe("ColumnMenuPanel", () => {
  const noop = { onRename: jest.fn(), onRecolor: jest.fn(), onToggleDone: jest.fn(), onMove: jest.fn(), onDelete: jest.fn() };
  it("offers Rename, Mark as Done and Delete for an empty column", () => {
    const html = renderToStaticMarkup(h(ColumnMenuPanel, { color: "#6366f1", name: "In review", isDone: false, taskCount: 0, index: 1, count: 3, ...noop }));
    expect(html).toContain("Rename");
    expect(html).toContain("Mark as Done");
    expect(html).toContain("Delete");
    expect(html).not.toContain("Move or delete its tasks first");
    expect(buttonTag(html, "Delete")).not.toContain(`disabled=""`);
  });
  it("offers a Colour choice of named 44px swatches with the current one marked", () => {
    const html = renderToStaticMarkup(h(ColumnMenuPanel, { ...noop, color: "#EF4444", name: "Backlog", isDone: false, taskCount: 0, index: 0, count: 3 }));
    expect(html).toContain("Colour");
    const swatches = html.split("<button").filter((b) => b.includes("aria-pressed"));
    expect(swatches).toHaveLength(COLUMN_SWATCHES.length);
    expect(COLUMN_SWATCHES.map((c) => c.value)).toContain("#6366f1");
    for (const sw of COLUMN_SWATCHES) expect(html).toContain(`aria-label="${sw.name}"`);
    for (const b of swatches) expect(b).toContain("h-11 w-11");
    const pressed = swatches.filter((b) => b.includes('aria-pressed="true"'));
    expect(pressed).toHaveLength(1);
    expect(pressed[0]).toContain('aria-label="Red"');
  });
  it("a Done column offers Mark as not done", () => {
    const html = renderToStaticMarkup(h(ColumnMenuPanel, { color: "#6366f1", name: "Shipped", isDone: true, taskCount: 0, index: 2, count: 3, ...noop }));
    expect(html).toContain("Mark as not done");
  });
  it("Delete is disabled with the reason when the column has tasks", () => {
    const html = renderToStaticMarkup(h(ColumnMenuPanel, { color: "#6366f1", name: "Backlog", isDone: false, taskCount: 1, index: 0, count: 3, ...noop }));
    expect(html).toContain("Move or delete its tasks first");
    expect(buttonTag(html, "Delete")).toContain('disabled=""');
  });
});
