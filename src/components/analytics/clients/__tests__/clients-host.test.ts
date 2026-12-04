import {
  PORTAL_HIDDEN_FEATURES,
  clientRowHref,
  clientsFeatureVisible,
} from "../clients-page-config";

describe("Clients page host", () => {
  it("portal hides the team-only features", () => {
    expect([...PORTAL_HIDDEN_FEATURES].sort()).toEqual(
      ["adsLinkRequest", "agencyPicker", "brain", "callrail", "delete", "loginPin", "muse", "releaseId", "signInLink"].sort(),
    );
    for (const f of PORTAL_HIDDEN_FEATURES) expect(clientsFeatureVisible("portal", f)).toBe(false);
  });

  it("team shows everything", () => {
    for (const f of PORTAL_HIDDEN_FEATURES) expect(clientsFeatureVisible("team", f)).toBe(true);
  });

  it("portal rows open the client report; team rows have no link", () => {
    expect(clientRowHref("portal", "c1")).toBe("/portal/clients/c1");
    expect(clientRowHref("team", "c1")).toBeNull();
  });
});
