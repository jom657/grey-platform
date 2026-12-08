import { portalDeniedTarget } from "../portal-redirect";

describe("portalDeniedTarget", () => {
  it("sends a team session with a stale or unknown scope to the agency list", () => {
    expect(portalDeniedTarget(true)).toBe("/admin/agencies");
  });
  it("sends everyone else to the sign-in page", () => {
    expect(portalDeniedTarget(false)).toBe("/client-login");
  });
});
