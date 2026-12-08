import {
  PORTAL_HIDDEN_FEATURES,
  clientProjectHref,
  clientRowHref,
  clientsFeatureVisible,
} from "../clients-page-config";

describe("Clients page host", () => {
  it("portal hides the team-only features", () => {
    expect([...PORTAL_HIDDEN_FEATURES].sort()).toEqual(
      ["adsLinkRequest", "agencyPicker", "brain", "callrail", "delete", "loginPin", "releaseId", "signInLink"].sort(),
    );
    for (const f of PORTAL_HIDDEN_FEATURES) expect(clientsFeatureVisible("portal", f)).toBe(false);
  });

  it("team shows everything", () => {
    for (const f of PORTAL_HIDDEN_FEATURES) expect(clientsFeatureVisible("team", f)).toBe(true);
  });

  it("portal rows open the client page; team rows open the client inside its agency", () => {
    expect(clientRowHref("portal", "c1")).toBe("/portal/clients/c1");
    expect(clientRowHref("team", "c1", "a1")).toBe("/admin/agencies/a1/clients/c1");
    expect(clientRowHref("team", "c1")).toBeNull();
  });

  it("the team's table inside the agency's portal opens the portal client page", () => {
    expect(clientRowHref("team", "c1", "a1", true)).toBe("/portal/clients/c1");
    expect(clientRowHref("team", "a/b", null, true)).toBe("/portal/clients/a%2Fb");
    expect(clientRowHref("team", "c1", "a1", false)).toBe("/admin/agencies/a1/clients/c1");
  });

  it("Project action links the client's project, and nothing when it has none", () => {
    const withProject = { id: "c1", linkedProject: { id: "p1" } };
    expect(clientProjectHref("team", withProject)).toBe("/projects/p1");
    expect(clientProjectHref("portal", withProject)).toBe("/portal/projects/c1");
    expect(clientProjectHref("team", { id: "c1", linkedProject: null })).toBeNull();
    expect(clientProjectHref("portal", { id: "c1", linkedProject: null })).toBeNull();
  });

  it("portal opens a client's project page before the project exists when Projects is on; team never does", () => {
    expect(clientProjectHref("portal", { id: "c1", linkedProject: null, projectOpenable: true })).toBe("/portal/projects/c1");
    expect(clientProjectHref("portal", { id: "c1", linkedProject: null, projectOpenable: false })).toBeNull();
    // Team: no project means "Create project" instead of a link.
    expect(clientProjectHref("team", { id: "c1", linkedProject: null, projectOpenable: true })).toBeNull();
  });
});
