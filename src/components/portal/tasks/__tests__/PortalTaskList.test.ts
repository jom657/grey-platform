import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("sonner", () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));
// The sheet's board actions import the column actions; the list never calls them.
jest.mock("@/actions/portal-projects", () => ({}));
jest.mock("@/actions/portal-tasks", () => ({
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

import { PortalTaskList, groupTasksByClient } from "../PortalTaskList";
import { filtersToQuery, parseTaskFilters } from "../portal-task-filters";
import type { AgencyTaskListRow } from "@/lib/agency-tasks/tasks";

function row(over: Partial<AgencyTaskListRow>): AgencyTaskListRow {
  return {
    id: "t",
    title: "Task",
    description: null,
    priority: "MEDIUM",
    dueDate: null,
    position: 0,
    columnId: "c",
    completedAt: null,
    commentCount: 0,
    linkCount: 0,
    onReport: false,
    clientAccountId: "a",
    clientName: "Acme",
    subprojectId: "s",
    subprojectName: "Agency tasks",
    boardOnReport: true,
    columnName: "To do",
    isDone: false,
    ...over,
  };
}

describe("parseTaskFilters", () => {
  it("reads valid values and ignores invalid ones", () => {
    expect(parseTaskFilters({ client: "c1", assignee: "u1", due: "week", done: "1" })).toEqual({
      client: "c1",
      assignee: "u1",
      due: "week",
      done: true,
    });
    expect(parseTaskFilters({ due: "soon", done: "yes", client: "", assignee: undefined })).toEqual({
      client: undefined,
      assignee: undefined,
      due: undefined,
      done: false,
    });
  });
  it("takes the first of repeated params", () => {
    expect(parseTaskFilters({ client: ["c1", "c2"] }).client).toBe("c1");
  });
});

describe("filtersToQuery", () => {
  it("builds a query with only set filters", () => {
    expect(filtersToQuery({ done: false })).toBe("");
    expect(filtersToQuery({ client: "c1", due: "overdue", done: true })).toBe("?client=c1&due=overdue&done=1");
  });
  it("round-trips sp together with a client", () => {
    const f = parseTaskFilters({ client: "c1", sp: "s1" });
    expect(f.sp).toBe("s1");
    expect(filtersToQuery(f)).toBe("?client=c1&sp=s1");
  });
  it("ignores sp without a client", () => {
    expect(parseTaskFilters({ sp: "s1" }).sp).toBeUndefined();
    expect(filtersToQuery({ sp: "s1", done: false })).toBe("");
  });
});

describe("groupTasksByClient", () => {
  it("groups by client name, clients sorted, keeping task order", () => {
    const groups = groupTasksByClient([
      row({ id: "1", clientAccountId: "b", clientName: "Beta" }),
      row({ id: "2", clientAccountId: "a", clientName: "Acme" }),
      row({ id: "3", clientAccountId: "b", clientName: "Beta" }),
    ]);
    expect(groups.map((g) => [g.clientName, g.tasks.map((t) => t.id)])).toEqual([
      ["Acme", ["2"]],
      ["Beta", ["1", "3"]],
    ]);
  });
});

const base = {
  people: {},
  staff: [{ id: "u1", name: "Sam", image: null }],
  clients: [{ id: "a", name: "Acme" }],
  filters: { done: false },
  meId: "u1" as string | null,
};

describe("PortalTaskList", () => {
  it("shows the empty state", () => {
    const html = renderToStaticMarkup(h(PortalTaskList, { ...base, tasks: [] }));
    expect(html).toContain("No open tasks");
  });

  it("renders one button per task, grouped under the client", () => {
    const html = renderToStaticMarkup(
      h(PortalTaskList, { ...base, tasks: [row({ id: "1", title: "Fix hours" }), row({ id: "2", title: "Write post", clientAccountId: "b", clientName: "Beta" })] }),
    );
    expect(html).toContain("Acme");
    expect(html).toContain("Beta");
    expect(html.match(/<button[^>]*data-task-id=/g)).toHaveLength(2);
    expect(html).toContain("Fix hours");
  });

  it("offers Mine only when signed in as an agency user", () => {
    expect(renderToStaticMarkup(h(PortalTaskList, { ...base, tasks: [] }))).toContain("Mine");
    expect(renderToStaticMarkup(h(PortalTaskList, { ...base, meId: null, tasks: [] }))).not.toContain("Mine");
  });

  it("has Overdue, This week and No date options and a Show done control", () => {
    const html = renderToStaticMarkup(h(PortalTaskList, { ...base, tasks: [] }));
    for (const t of ["Overdue", "This week", "No date", "Show done"]) expect(html).toContain(t);
  });

  it("marks done tasks when shown", () => {
    const html = renderToStaticMarkup(
      h(PortalTaskList, { ...base, filters: { done: true }, tasks: [row({ id: "1", title: "Old", isDone: true, columnName: "Done" })] }),
    );
    expect(html).toContain("Old");
    expect(html).not.toContain("No open tasks");
  });

  it("hides the Sub-project select until a client is chosen", () => {
    const subprojects = [{ id: "s1", name: "SEO" }];
    expect(renderToStaticMarkup(h(PortalTaskList, { ...base, subprojects, tasks: [] }))).not.toContain("Sub-project");
    const html = renderToStaticMarkup(h(PortalTaskList, { ...base, filters: { done: false, client: "a", sp: "s1" }, subprojects, tasks: [] }));
    expect(html).toContain('aria-label="Sub-project"');
    expect(html).toContain("All sub-projects");
    expect(html).toContain("SEO");
  });

  it("hides the select when the client has no sub-project yet", () => {
    const html = renderToStaticMarkup(h(PortalTaskList, { ...base, filters: { done: false, client: "a" }, subprojects: [], tasks: [] }));
    expect(html).not.toContain("Sub-project");
  });

  it("labels each row with the sub-project", () => {
    const html = renderToStaticMarkup(h(PortalTaskList, { ...base, tasks: [row({ id: "1", subprojectName: "Local SEO" })] }));
    expect(html).toContain("Acme");
    expect(html).toContain("Local SEO");
    expect(html).toContain("Acme \u00b7 Local SEO");
  });

  it("names no platform", () => {
    expect(renderToStaticMarkup(h(PortalTaskList, { ...base, tasks: [] })).toLowerCase()).not.toContain("magnet");
  });
});
