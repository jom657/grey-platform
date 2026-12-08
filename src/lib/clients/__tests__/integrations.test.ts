/**
 * @jest-environment node
 */
// The Clients list's Integrations column reads linked data sources, not the old MagnetOS id fields.
const tenantFindMany = jest.fn();
const prismaFindMany = jest.fn();
const tenantDb = jest.fn(() => ({ clientAccount: { findMany: tenantFindMany } }));
jest.mock("@/lib/tenant/db", () => ({ tenantDb }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { clientAccount: { findMany: prismaFindMany } } }));

import { clientIntegrations } from "../integrations";
import { clientLinksById, clientLinksOrEmpty } from "../client-links";
import { NO_LINKS } from "@/lib/analytics/types";

const id = (service: string, extra: Partial<{ externalId: string; active: boolean; releasedAt: Date | null }> = {}) => ({
  analyticsKey: 1,
  service,
  externalId: extra.externalId ?? `${service}-1`,
  label: null,
  active: extra.active ?? true,
  releasedAt: extra.releasedAt ?? null,
});
const row = (clientId: string, ids: ReturnType<typeof id>[], lsaCustomerId: string | null = null) => ({
  id: clientId,
  analyticsKey: 7,
  agencyId: "agA",
  businessName: "Acme",
  website: null,
  status: "ACTIVE",
  lsaCustomerId,
  dataSources: [{ service: "any", ids }],
});

beforeEach(() => jest.clearAllMocks());

describe("clientIntegrations", () => {
  it("lists linked accounts in display order, plus typed map grid and AdviceLocal links", () => {
    const links = { ...NO_LINKS, gbp: true, gsc: true, googleAds: true };
    expect(clientIntegrations({ links, geogridLinks: "https://grid", adviceLocalLink: " " })).toEqual(["gsc", "gbp", "googleAds", "geogrid"]);
  });

  it("ignores the old MagnetOS id fields", () => {
    const legacy = { gaId: "123", googleAdsId: "456", links: undefined } as Parameters<typeof clientIntegrations>[0];
    expect(clientIntegrations(legacy)).toEqual([]);
  });
});

describe("clientLinksById", () => {
  it("counts only active, unreleased ids; LSA when an Ads id is listed as LSA", async () => {
    prismaFindMany.mockResolvedValue([
      row("c1", [id("GOOGLE_GSC"), id("GOOGLE_ADS", { externalId: "1234567890" }), id("GOOGLE_GA", { active: false }), id("GOOGLE_GBP", { releasedAt: new Date() })], "1234567890"),
    ]);
    const m = await clientLinksById(["c1"], null);
    expect(m.get("c1")).toMatchObject({ gsc: true, googleAds: true, lsa: true, ga: false, gbp: false });
    expect(tenantDb).not.toHaveBeenCalled();
  });

  it("portal reads go through the agency's tenantDb, so another agency's client reads as nothing", async () => {
    tenantFindMany.mockResolvedValue([]);
    const m = await clientLinksById(["clientOfAgencyA"], "agB");
    expect(tenantDb).toHaveBeenCalledWith("agB");
    expect(prismaFindMany).not.toHaveBeenCalled();
    expect(m.size).toBe(0);
  });

  it("a failed read leaves the column empty instead of failing the list", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    prismaFindMany.mockRejectedValue(new Error("db down"));
    expect((await clientLinksOrEmpty(["c1"], null)).size).toBe(0);
    spy.mockRestore();
  });
});
