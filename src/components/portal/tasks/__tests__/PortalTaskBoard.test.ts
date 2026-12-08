import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgencyBoard } from "@/lib/agency-tasks/board";

jest.mock("sonner", () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));
jest.mock("@/actions/portal-tasks", () => ({
  createPortalTask: jest.fn(),
  movePortalTask: jest.fn(),
  getPortalTask: jest.fn(),
  updatePortalTask: jest.fn(),
  deletePortalTask: jest.fn(),
  setPortalTaskAssignees: jest.fn(),
  addPortalTaskComment: jest.fn(),
  deletePortalTaskComment: jest.fn(),
  addPortalTaskLink: jest.fn(),
  removePortalTaskLink: jest.fn(),
  setPortalTaskOnReport: jest.fn(),
  movePortalTaskToSubproject: jest.fn(),
}));
jest.mock("@/actions/portal-projects", () => ({
  createPortalColumn: jest.fn(),
  updatePortalColumn: jest.fn(),
  deletePortalColumn: jest.fn(),
  setPortalColumnDone: jest.fn(),
  reorderPortalColumns: jest.fn(),
}));
// The team board actions pull in the whole team action layer; the portal never calls them.
jest.mock("@/actions/tasks", () => ({ createTask: jest.fn(), moveTask: jest.fn() }));
jest.mock("@/actions/columns", () => ({ reorderColumns: jest.fn(), deleteColumn: jest.fn(), setColumnDone: jest.fn(), createColumn: jest.fn() }));

import { toast } from "sonner";
import * as actions from "@/actions/portal-tasks";
import * as projectActions from "@/actions/portal-projects";
import { PortalTaskBoard } from "../PortalTaskBoard";
import { PortalTaskSheetBody, changeOnReport, changeSubproject, settleSave } from "../PortalTaskSheet";
import { portalBoardActions, reportResult } from "../portal-board-actions";
import { agencyAssigneeIds, descriptionPatch, editedText, extrasLine, toColumnsWithTasks, toggleAgencyAssignee } from "../portal-board-model";

const virtualBoard: AgencyBoard = {
  projectId: null,
  subprojectId: null,
  columns: [
    { id: "virtual:0", name: "To do", position: 0, isDone: false, color: "#6366f1", tasks: [] },
    { id: "virtual:1", name: "Doing", position: 1, isDone: false, color: "#6366f1", tasks: [] },
    { id: "virtual:2", name: "Done", position: 2, isDone: true, color: "#6366f1", tasks: [] },
  ],
};

const realBoard: AgencyBoard = {
  projectId: "p1",
  subprojectId: "s1",
  columns: [
    {
      id: "c1",
      name: "To do",
      position: 0,
      isDone: false,
      color: "#22c55e",
      tasks: [
        {
          id: "t1",
          title: "Fix the footer",
          description: null,
          priority: "HIGH",
          dueDate: new Date("2026-12-24T00:00:00Z"),
          position: 0,
          columnId: "c1",
          completedAt: null,
          commentCount: 3,
          linkCount: 2,
          onReport: true,
        },
      ],
    },
    { id: "c2", name: "Doing", position: 1, isDone: false, color: "#6366f1", tasks: [] },
    { id: "c3", name: "Done", position: 2, isDone: true, color: "#6366f1", tasks: [] },
  ],
};
const people = {
  t1: [
    { id: "u1", name: "Pat Agency", image: null, fromAgency: true },
    { id: "u2", name: "Terry Team", image: null, fromAgency: false },
  ],
};

beforeEach(() => jest.clearAllMocks());

describe("toColumnsWithTasks", () => {
  it("maps virtual columns to three empty columns with blank ids for the team-only fields", () => {
    const cols = toColumnsWithTasks(virtualBoard, {});
    expect(cols.map((c) => c.name)).toEqual(["To do", "Doing", "Done"]);
    expect(cols.map((c) => c.id)).toEqual(["virtual:0", "virtual:1", "virtual:2"]);
    expect(cols[2].isDone).toBe(true);
  });

  it("carries each column's colour (virtual columns get the default)", () => {
    expect(toColumnsWithTasks(realBoard, {})[0].color).toBe("#22c55e");
    expect(toColumnsWithTasks(virtualBoard, {}).map((c) => c.color)).toEqual(["#6366f1", "#6366f1", "#6366f1"]);
  });

  it("maps a task with counts, assignees (email blank) and no departments", () => {
    const t = toColumnsWithTasks(realBoard, people)[0].tasks[0];
    expect(t).toMatchObject({ id: "t1", title: "Fix the footer", columnId: "c1", departments: [], subtasks: [] });
    expect(t._count?.comments).toBe(3);
    expect(t.links).toHaveLength(2);
    expect(t.assignees.map((a) => [a.id, a.email])).toEqual([["u1", ""], ["u2", ""]]);
  });
});

describe("assignee helpers", () => {
  it("sends only agency users", () => {
    expect(agencyAssigneeIds(people.t1)).toEqual(["u1"]);
  });
  it("toggles an agency user on and off", () => {
    expect(toggleAgencyAssignee(["u1"], "u3")).toEqual(["u1", "u3"]);
    expect(toggleAgencyAssignee(["u1", "u3"], "u1")).toEqual(["u3"]);
  });
});

describe("PortalTaskBoard markup", () => {
  it("renders three columns from virtual ids, in both layouts", () => {
    const html = renderToStaticMarkup(h(PortalTaskBoard, { clientId: "c", board: virtualBoard, people: {} }));
    for (const name of ["To do", "Doing", "Done"]) expect(html).toContain(name);
    expect(html).toContain("hidden md:block");
    expect(html).toContain("md:hidden");
  });

  it("a card shows title, due date, comment and link counts, and the team user's avatar", () => {
    const html = renderToStaticMarkup(h(PortalTaskBoard, { clientId: "c", board: realBoard, people }));
    expect(html).toContain("Fix the footer");
    expect(html).toContain("Dec 24");
    expect(html).toContain(">3<");
    expect(html).toContain(">2<");
    expect(html).toContain("TT"); // Terry Team (team user) initials
  });

  it("the phone list is grouped by column with a 44px Move to control per task", () => {
    const html = renderToStaticMarkup(h(PortalTaskBoard, { clientId: "c", board: realBoard, people }));
    expect(html).toContain("Move to");
    expect(html).toMatch(/<select[^>]*min-h-\[44px\]/);
    expect(html).toContain('<option value="c2">Doing</option>');
  });
});

describe("reportResult and portalBoardActions", () => {
  it("shows a toast with the error for a failed result", () => {
    expect(reportResult({ ok: false, error: "Only admins and managers can change this" })).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("Only admins and managers can change this");
  });
  it("is quiet for an ok result", () => {
    expect(reportResult({ ok: true })).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
  });
  it("createTask calls createPortalTask with the title and surfaces a failure as { error }", async () => {
    (actions.createPortalTask as jest.Mock).mockResolvedValue({ ok: false, error: "Tasks aren't turned on for your agency." });
    const fd = new FormData();
    fd.set("title", "New thing");
    const out = await portalBoardActions("client1").createTask("", "", "virtual:0", fd);
    expect(actions.createPortalTask).toHaveBeenCalledWith("client1", "virtual:0", "New thing");
    expect(out).toEqual({ error: "Tasks aren't turned on for your agency." });
    expect(toast.error).toHaveBeenCalledWith("Tasks aren't turned on for your agency.");
  });
  it("createTask returns {} on success and moveTask calls movePortalTask", async () => {
    (actions.createPortalTask as jest.Mock).mockResolvedValue({ ok: true, id: "n1" });
    (actions.movePortalTask as jest.Mock).mockResolvedValue({ ok: true });
    const fd = new FormData();
    fd.set("title", "x");
    const a = portalBoardActions("client1");
    expect(await a.createTask("", "", "c1", fd)).toEqual({});
    await a.moveTask("t1", "c2", 0);
    expect(actions.movePortalTask).toHaveBeenCalledWith("t1", "c2", 0);
    expect(a.teamExtras).toBe(false);
    expect(a.columns).toBeUndefined();
  });
});

describe("PortalTaskSheetBody", () => {
  const detail = {
    task: { ...realBoard.columns[0].tasks[0], clientAccountId: "c" },
    comments: [],
    links: [],
    assignees: people.t1,
    staff: [{ id: "u1", name: "Pat Agency", image: null }],
    subproject: { id: "s1", name: "Agency tasks" },
    siblings: [{ id: "s1", name: "Agency tasks" }],
    extras: { attachments: 0, subtasks: 0 },
  };
  it("shows Show on report checked by default", () => {
    const html = renderToStaticMarkup(h(PortalTaskSheetBody, { detail, onChanged: jest.fn(), onClose: jest.fn() }));
    expect(html).toContain("Show on report");
    expect(html).toMatch(/role="switch"[^>]*aria-checked="true"/);
  });
  it("team assignees show read-only with no remove control", () => {
    const html = renderToStaticMarkup(h(PortalTaskSheetBody, { detail, onChanged: jest.fn(), onClose: jest.fn() }));
    expect(html).toContain("Terry Team");
    const chip = html.slice(html.lastIndexOf("<span", html.indexOf("Terry Team")), html.indexOf("Terry Team"));
    expect(chip).not.toContain("<button");
    expect(chip).not.toContain("aria-pressed");
    // The agency user is the only pressable assignee chip.
    expect(html.match(/aria-pressed/g)).toHaveLength(1);
  });
  it("settleSave: latest success keeps the screen and advances saved", () => {
    expect(settleSave({ ok: true, isLatest: true, attempted: "HIGH", lastSaved: "LOW" })).toEqual({ show: undefined, saved: "HIGH" });
  });
  it("settleSave: latest refusal reverts to the last saved value", () => {
    expect(settleSave({ ok: false, isLatest: true, attempted: "HIGH", lastSaved: "LOW" })).toEqual({ show: "LOW", saved: "LOW" });
  });
  it("settleSave: a newer edit pending means no revert", () => {
    expect(settleSave({ ok: false, isLatest: false, attempted: "HIGH", lastSaved: "LOW" })).toEqual({ show: undefined, saved: "LOW" });
  });
  it("settleSave: a stale success does not regress or advance saved", () => {
    expect(settleSave({ ok: true, isLatest: false, attempted: "HIGH", lastSaved: "URGENT" })).toEqual({ show: undefined, saved: "URGENT" });
  });
  it("switching it off calls setPortalTaskOnReport(id, false)", async () => {
    (actions.setPortalTaskOnReport as jest.Mock).mockResolvedValue({ ok: true });
    expect(await changeOnReport("t1", false)).toBe(true);
    expect(actions.setPortalTaskOnReport).toHaveBeenCalledWith("t1", false);
  });
  it("a failed switch shows the toast", async () => {
    (actions.setPortalTaskOnReport as jest.Mock).mockResolvedValue({ ok: false, error: "Only admins and managers can change this" });
    expect(await changeOnReport("t1", false)).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("Only admins and managers can change this");
  });
});

describe("sub-projects in the task sheet", () => {
  const detail = {
    task: { ...realBoard.columns[0].tasks[0], clientAccountId: "c" },
    comments: [],
    links: [],
    assignees: people.t1,
    staff: [{ id: "u1", name: "Pat Agency", image: null }],
    subproject: { id: "s1", name: "Agency tasks" },
    siblings: [
      { id: "s1", name: "Agency tasks" },
      { id: "s2", name: "Website" },
    ],
    extras: { attachments: 2, subtasks: 3 },
  };
  it("shows a Sub-project select with the siblings, the current one selected", () => {
    const html = renderToStaticMarkup(h(PortalTaskSheetBody, { detail, onChanged: jest.fn(), onClose: jest.fn() }));
    expect(html).toContain("Sub-project");
    expect(html).toContain('<option value="s1" selected="">Agency tasks</option>');
    expect(html).toContain('<option value="s2">Website</option>');
  });
  it("shows the extras line when the task has attachments or subtasks", () => {
    const html = renderToStaticMarkup(h(PortalTaskSheetBody, { detail, onChanged: jest.fn(), onClose: jest.fn() }));
    expect(html).toContain("Has 2 attachments and 3 subtasks");
  });
  it("no extras line when both counts are 0", () => {
    const html = renderToStaticMarkup(
      h(PortalTaskSheetBody, { detail: { ...detail, extras: { attachments: 0, subtasks: 0 } }, onChanged: jest.fn(), onClose: jest.fn() }),
    );
    expect(html).not.toContain("Has ");
  });
  it("read-only (team MEMBER) disables every control in the sheet", () => {
    const html = renderToStaticMarkup(h(PortalTaskSheetBody, { detail, onChanged: jest.fn(), onClose: jest.fn(), readOnly: true }));
    expect(html).toMatch(/<fieldset[^>]*disabled=""/);
  });
  it("changeSubproject calls movePortalTaskToSubproject and reports a refusal", async () => {
    (actions.movePortalTaskToSubproject as jest.Mock).mockResolvedValue({ ok: false, error: "Only admins and managers can change this" });
    expect(await changeSubproject("t1", "s2")).toBe(false);
    expect(actions.movePortalTaskToSubproject).toHaveBeenCalledWith("t1", "s2");
    expect(toast.error).toHaveBeenCalledWith("Only admins and managers can change this");
  });
  it("nothing in the sheet says Magnet", () => {
    const html = renderToStaticMarkup(h(PortalTaskSheetBody, { detail, onChanged: jest.fn(), onClose: jest.fn() }));
    expect(html).not.toMatch(/magnet/i);
  });
});

describe("extrasLine", () => {
  it("words the counts", () => {
    expect(extrasLine({ attachments: 2, subtasks: 3 })).toBe("Has 2 attachments and 3 subtasks");
    expect(extrasLine({ attachments: 1, subtasks: 0 })).toBe("Has 1 attachment");
    expect(extrasLine({ attachments: 0, subtasks: 1 })).toBe("Has 1 subtask");
    expect(extrasLine({ attachments: 0, subtasks: 0 })).toBeNull();
  });
});

describe("editedText (titles are never saved back scrubbed)", () => {
  it("an untouched title sends nothing, even when it differs from the stored text", () => {
    // The server showed "Acme site fix" for a stored "Magnet site fix"; blurring without typing saves nothing.
    expect(editedText({ value: "Acme site fix", saved: "Acme site fix", edited: false })).toBeNull();
  });
  it("a real edit sends what the user typed", () => {
    expect(editedText({ value: "Acme site fixes", saved: "Acme site fix", edited: true })).toBe("Acme site fixes");
  });
  it("typing and putting it back sends nothing; blank sends nothing", () => {
    expect(editedText({ value: "Acme site fix", saved: "Acme site fix", edited: true })).toBeNull();
    expect(editedText({ value: "  ", saved: "Acme site fix", edited: true })).toBeNull();
  });
});

describe("descriptionPatch (descriptions are never saved back scrubbed)", () => {
  it("an untouched description sends nothing, even when it differs from the stored text", () => {
    // Stored "Call Magnet first", shown "Call Acme first": blurring without typing saves nothing.
    expect(descriptionPatch({ value: "Call Acme first", saved: "Call Acme first", edited: false })).toBeNull();
  });
  it("a real edit sends what the user typed; clearing sends null", () => {
    expect(descriptionPatch({ value: "Call Acme today", saved: "Call Acme first", edited: true })).toEqual({ description: "Call Acme today" });
    expect(descriptionPatch({ value: "  ", saved: "Call Acme first", edited: true })).toEqual({ description: null });
  });
  it("typing and putting it back sends nothing", () => {
    expect(descriptionPatch({ value: "Call Acme first", saved: "Call Acme first", edited: true })).toBeNull();
  });
});

describe("portal column editing actions", () => {
  it("are absent without a real sub-project (virtual) or when editing is off", () => {
    expect(portalBoardActions("client1", undefined, { subprojectId: null, editColumns: true }).columnEdit).toBeUndefined();
    expect(portalBoardActions("client1", undefined, { subprojectId: "s1", editColumns: false }).columnEdit).toBeUndefined();
  });
  it("call the portal column actions for the sub-project and refresh on success", async () => {
    const refresh = jest.fn();
    for (const fn of ["createPortalColumn", "updatePortalColumn", "deletePortalColumn", "setPortalColumnDone", "reorderPortalColumns"] as const) {
      (projectActions[fn] as jest.Mock).mockResolvedValue({ ok: true });
    }
    const edit = portalBoardActions("client1", refresh, { subprojectId: "s1", editColumns: true }).columnEdit!;
    expect(await edit.create("Review")).toBe(true);
    expect(projectActions.createPortalColumn).toHaveBeenCalledWith("s1", "Review");
    await edit.rename("c1", "Backlog");
    expect(projectActions.updatePortalColumn).toHaveBeenCalledWith("c1", { name: "Backlog" });
    await edit.recolor("c1", "#22c55e");
    expect(projectActions.updatePortalColumn).toHaveBeenCalledWith("c1", { color: "#22c55e" });
    await edit.setDone("c2", true);
    expect(projectActions.setPortalColumnDone).toHaveBeenCalledWith("c2", true);
    await edit.remove("c2");
    expect(projectActions.deletePortalColumn).toHaveBeenCalledWith("c2");
    await edit.reorder(["c2", "c1"]);
    expect(projectActions.reorderPortalColumns).toHaveBeenCalledWith("s1", ["c2", "c1"]);
    expect(refresh).toHaveBeenCalledTimes(6);
  });
  it("a refusal toasts and returns false", async () => {
    (projectActions.deletePortalColumn as jest.Mock).mockResolvedValue({ ok: false, error: "Keep at least one Done column" });
    const edit = portalBoardActions("client1", jest.fn(), { subprojectId: "s1", editColumns: true }).columnEdit!;
    expect(await edit.remove("c3")).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("Keep at least one Done column");
  });
});
