import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PortalProjectList } from "../PortalProjectList";

const clients = [
  { id: "c1", name: "A Plumbing", hasProject: true, subprojectCount: 3 },
  { id: "c2", name: "B Roofing", hasProject: true, subprojectCount: 1 },
  { id: "c3", name: "C Electric", hasProject: false, subprojectCount: 0 },
];
const html = (c = clients) => renderToStaticMarkup(h(PortalProjectList, { clients: c }));

describe("PortalProjectList", () => {
  it("lists each client linking to its project with the sub-project count", () => {
    const out = html();
    expect(out).toContain('href="/portal/projects/c1"');
    expect(out).toContain("3 sub-projects");
    expect(out).toContain("1 sub-project<");
    expect(out).not.toContain("1 sub-projects");
  });

  it("shows Start project for a client with no project, after those with one", () => {
    const out = html();
    expect(out).toContain("Start project");
    expect(out).toContain('href="/portal/projects/c3"');
    expect(out.indexOf("A Plumbing")).toBeLessThan(out.indexOf("C Electric"));
  });

  it("shows Start project, not 0 sub-projects, for a project with no sub-projects", () => {
    const out = html([{ id: "c4", name: "D Pools", hasProject: true, subprojectCount: 0 }]);
    expect(out).toContain("Start project");
    expect(out).not.toContain("0 sub-projects");
    expect(out).toContain('href="/portal/projects/c4"');
  });

  it("rows are 44px links and there is an All open tasks link", () => {
    const out = html();
    expect(out).toContain("min-h-[44px]");
    expect(out).toContain('href="/portal/tasks"');
    expect(out).toContain("All open tasks");
  });

  it("shows an empty state with no active clients, still linking to all tasks", () => {
    const out = html([]);
    expect(out).toContain("No active clients yet");
    expect(out).toContain('href="/portal/tasks"');
  });

  it("uses semantic tokens only", () => {
    expect(html()).not.toMatch(/#[0-9a-f]{3,6}|rgba\(/i);
  });
});
