// Portal automation settings (read-only): only what the agency's package
// includes, never a secret field, never another agency's client.
const clientFindFirst = jest.fn();
const gbp = jest.fn();
const blog = jest.fn();
const photo = jest.fn();
const seo = jest.fn();
const autoClients = jest.fn();
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: jest.fn(() => ({
    clientAccount: { findFirst: clientFindFirst },
    gbpAutomationConfig: { findFirst: gbp },
    blogAutomationConfig: { findFirst: blog },
    photoAutomationConfig: { findFirst: photo },
    seoFixConfig: { findFirst: seo },
    automationClient: { findMany: autoClients },
  })),
}));
const getAgencyFeatures = jest.fn();
const lsaEnabledFor = jest.fn();
jest.mock("@/lib/platform/agency-info", () => ({ getAgencyFeatures, lsaEnabledFor }));

import { getPortalAutomations } from "@/lib/portal/automations";

const SECRET_FIELDS = ["wpAppPasswordEnc", "wpUsername", "wpSiteUrl", "signature", "replyInstructions", "postDriveFolderId", "photosFolderId", "seoSheetId", "geoPoints", "notifyWhatsapp", "design"];

beforeEach(() => {
  jest.clearAllMocks();
  clientFindFirst.mockResolvedValue({ id: "c1", lsaCustomerId: "123", callrailLeadsEnabledAt: null });
  gbp.mockResolvedValue({ enabled: true, monitorEnabled: true, replyMode: "AUTO", autoPostMinStars: 4, postsEnabled: true, postAutoPublish: false, postCadence: "WEEKLY" });
  blog.mockResolvedValue({ cadence: "MONTHLY", autoPublish: true, approveTopicsFirst: false });
  photo.mockResolvedValue({ autoPublish: false, maxPerRun: 5 });
  seo.mockResolvedValue({ enabled: true, cap: 10, lastScanAt: null });
  autoClients.mockResolvedValue([{ enabled: true, automation: { key: "monthly-highlights", name: "Monthly highlights" } }]);
  lsaEnabledFor.mockResolvedValue(true);
});

it("returns null for a client the agency doesn't own", async () => {
  clientFindFirst.mockResolvedValue(null);
  getAgencyFeatures.mockResolvedValue(["tool:gbp"]);
  await expect(getPortalAutomations("B", "clientOfA")).resolves.toBeNull();
  expect(gbp).not.toHaveBeenCalled();
});

it("shows only automations in the agency's package", async () => {
  getAgencyFeatures.mockResolvedValue(["tool:gbp", "tool:lsa"]);
  const rows = await getPortalAutomations("B", "c1");
  expect(rows!.map((r) => r.key)).toEqual(["gbp-reviews", "gbp-posts", "lsa"]);
  expect(blog).not.toHaveBeenCalled();
  expect(photo).not.toHaveBeenCalled();
});

it("includes custom automations only when their automation:<key> feature is on", async () => {
  getAgencyFeatures.mockResolvedValue(["automation:monthly-highlights"]);
  autoClients.mockResolvedValue([
    { enabled: true, automation: { key: "monthly-highlights", name: "Monthly highlights" } },
    { enabled: true, automation: { key: "secret-internal", name: "Internal" } },
  ]);
  const rows = await getPortalAutomations("B", "c1");
  expect(rows!.map((r) => r.label)).toEqual(["Monthly highlights"]);
});

it("never selects a secret field", async () => {
  getAgencyFeatures.mockResolvedValue(["tool:gbp", "tool:lsa", "tool:content", "tool:photos", "tool:seo-fixes"]);
  await getPortalAutomations("B", "c1");
  for (const m of [gbp, blog, photo, seo]) {
    const select = m.mock.calls[0][0].select as Record<string, unknown>;
    expect(select).toBeDefined();
    for (const f of SECRET_FIELDS) expect(select).not.toHaveProperty(f);
  }
});

it("shows posts as off when the client's Business Profile switch is off", async () => {
  getAgencyFeatures.mockResolvedValue(["tool:gbp"]);
  gbp.mockResolvedValue({ enabled: false, monitorEnabled: true, replyMode: "MANUAL", autoPostMinStars: 4, postsEnabled: true, postAutoPublish: true, postCadence: "WEEKLY" });
  const posts = (await getPortalAutomations("B", "c1"))!.find((r) => r.key === "gbp-posts");
  expect(posts).toMatchObject({ state: "off", details: [] });
});

it("describes each automation's state", async () => {
  getAgencyFeatures.mockResolvedValue(["tool:gbp", "tool:content", "tool:photos", "tool:seo-fixes"]);
  photo.mockResolvedValue(null);
  const rows = await getPortalAutomations("B", "c1");
  const byKey = Object.fromEntries(rows!.map((r) => [r.key, r]));
  expect(byKey["gbp-reviews"].state).toBe("on");
  expect(byKey["blog"].state).toBe("on");
  expect(byKey["photos"].state).toBe("not_set_up");
  expect(byKey["seo-fixes"].state).toBe("on");
});

it("shows CallRail lead alerts when enabled on the client", async () => {
  getAgencyFeatures.mockResolvedValue([]);
  clientFindFirst.mockResolvedValue({ id: "c1", lsaCustomerId: null, callrailLeadsEnabledAt: new Date("2026-11-01") });
  const rows = await getPortalAutomations("B", "c1");
  expect(rows!.map((r) => [r.key, r.state])).toEqual([["callrail", "on"]]);
});
