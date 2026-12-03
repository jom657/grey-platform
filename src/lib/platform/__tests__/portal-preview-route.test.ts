// src/proxy.ts for non-agency sessions on /portal: only an ADMIN holding a
// valid preview cookie signed for them gets in; nothing else changes.
import { portalPreviewDecision } from "@/lib/platform/agency-routes";
import { signPreviewToken } from "@/lib/agencies/preview-token";

beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret";
});

const valid = () => signPreviewToken({ agencyId: "agA", adminUserId: "admin1" });

it("lets an ADMIN with their own valid preview cookie reach /portal and its pages", () => {
  expect(portalPreviewDecision("/portal", { role: "ADMIN", userId: "admin1" }, valid())).toBe("pass");
  expect(portalPreviewDecision("/portal/clients/x", { role: "ADMIN", userId: "admin1" }, valid())).toBe("pass");
});

it("sends everyone else on /portal to sign-in", () => {
  expect(portalPreviewDecision("/portal", { role: "ADMIN", userId: "admin1" }, undefined)).toBe("redirect");
  expect(portalPreviewDecision("/portal", { role: "ADMIN", userId: "admin2" }, valid())).toBe("redirect");
  expect(portalPreviewDecision("/portal", { role: "MANAGER", userId: "admin1" }, valid())).toBe("redirect");
  expect(portalPreviewDecision("/portal", { role: "CLIENT", userId: "admin1" }, valid())).toBe("redirect");
  expect(portalPreviewDecision("/portal", null, valid())).toBe("redirect");
  expect(portalPreviewDecision("/portal", { role: "ADMIN", userId: "admin1" }, `${valid()}x`)).toBe("redirect");
  const expired = signPreviewToken({ agencyId: "agA", adminUserId: "admin1" }, Date.now() - 61 * 60_000);
  expect(portalPreviewDecision("/portal", { role: "ADMIN", userId: "admin1" }, expired)).toBe("redirect");
});

it("opens no other route: outside /portal it never decides anything", () => {
  for (const p of ["/", "/admin/agencies", "/portalx", "/api/portal", "/projects"]) {
    expect(portalPreviewDecision(p, { role: "ADMIN", userId: "admin1" }, valid())).toBe("none");
    expect(portalPreviewDecision(p, null, undefined)).toBe("none");
  }
});
