/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { clientAccount: { findMany: jest.fn() }, clientDataSourceId: { findMany: jest.fn() } },
}));
jest.mock("@/lib/platform/client-login", () => {
  class ClientLoginError extends Error {}
  return { resolveClientLogin: jest.fn(), ClientLoginError };
});
jest.mock("@/lib/platform/visible-properties", () => ({ gscSites: jest.fn(), gaProperties: jest.fn() }));
jest.mock("@/lib/platform/data-source-card", () => ({ saveDataSourceIds: jest.fn() }));

import prisma from "@/lib/prisma";
import { ClientLoginError, resolveClientLogin } from "@/lib/platform/client-login";
import { gaProperties, gscSites } from "@/lib/platform/visible-properties";
import { saveDataSourceIds } from "@/lib/platform/data-source-card";
import { applyAccountLinks, proposeAccountLinks } from "../link-matching";

const p = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const resolve = resolveClientLogin as jest.Mock;
const gsc = gscSites as jest.Mock;
const ga = gaProperties as jest.Mock;
const save = saveDataSourceIds as jest.Mock;

type C = { id: string; businessName: string; website: string | null; agencyId?: string; has?: string[] };
/** The agency's clients (first query) and every active client's website (second). */
function clients(mine: C[], others: C[] = []) {
  p.clientAccount.findMany.mockImplementation(async (args: { where: { agencyId?: string } }) =>
    args.where.agencyId
      ? mine.map((c) => ({
          id: c.id,
          businessName: c.businessName,
          website: c.website,
          dataSources: (c.has ?? []).map((service) => ({ service, ids: [{ id: "x" }] })),
        }))
      : [...mine, ...others].map((c) => ({ id: c.id, website: c.website })),
  );
}
const taken = (rows: { service: string; externalId: string; clientAccountId: string }[]) =>
  p.clientDataSourceId.findMany.mockResolvedValue(
    rows.map((r) => ({ service: r.service, externalId: r.externalId, dataSource: { clientAccountId: r.clientAccountId } })),
  );
const of = (r: Awaited<ReturnType<typeof proposeAccountLinks>>, clientId: string, service: string) =>
  r.proposals.find((x) => x.clientId === clientId && x.service === service);

beforeEach(() => {
  jest.clearAllMocks();
  resolve.mockResolvedValue({ kind: "GREY", credentialKey: "GREY:p1" });
  gsc.mockResolvedValue([]);
  ga.mockResolvedValue([]);
  taken([]);
  save.mockResolvedValue({ ok: true });
});

describe("proposeAccountLinks", () => {
  it("offers the Search Console site on the client's website", async () => {
    clients([{ id: "c1", businessName: "Acme Roofing", website: "https://www.acme.com/" }]);
    gsc.mockResolvedValue([
      { id: "https://www.acme.com/", label: "https://www.acme.com/" },
      { id: "https://www.other.com/", label: "https://www.other.com/" },
    ]);
    const r = await proposeAccountLinks("a1");
    expect(of(r, "c1", "GOOGLE_GSC")).toEqual({
      clientId: "c1",
      clientName: "Acme Roofing",
      service: "GOOGLE_GSC",
      reason: "website",
      options: [{ id: "https://www.acme.com/", label: "https://www.acme.com/" }],
    });
    expect(of(r, "c1", "GOOGLE_GA")).toBeUndefined();
  });

  it("picks the one domain property when several sites match", async () => {
    clients([{ id: "c1", businessName: "Acme", website: "acme.com" }]);
    gsc.mockResolvedValue([
      { id: "https://www.acme.com/", label: "https://www.acme.com/" },
      { id: "sc-domain:acme.com", label: "sc-domain:acme.com" },
    ]);
    expect(of(await proposeAccountLinks("a1"), "c1", "GOOGLE_GSC")?.options.map((o) => o.id)).toEqual(["sc-domain:acme.com"]);
  });

  it("matches GA4 by the property's website first, then by name, and lists every match", async () => {
    clients([
      { id: "c1", businessName: "Paget Dental", website: "pagetdentalgroup.com" },
      { id: "c2", businessName: "Harper Clinic", website: "harperclinicutah.com" },
      { id: "c3", businessName: "JNT Dental", website: "jntdental.com" },
    ]);
    ga.mockResolvedValue([
      { id: "1", label: "Paget Group · GA4", website: "https://www.pagetdentalgroup.com" },
      { id: "2", label: "Harper Clinic · Harper Clinic", website: null },
      { id: "3", label: "JNT Dental · JNT Dental - GA4", website: null },
      { id: "4", label: "JNT Dental · JNT Dental - GA4", website: null },
    ]);
    const r = await proposeAccountLinks("a1");
    expect(ga).toHaveBeenCalledWith(expect.anything(), true, expect.any(Function));
    expect(of(r, "c1", "GOOGLE_GA")).toMatchObject({ reason: "website", options: [{ id: "1", label: "Paget Group · GA4" }] });
    expect(of(r, "c2", "GOOGLE_GA")).toMatchObject({ reason: "name", options: [{ id: "2" }] });
    expect(of(r, "c3", "GOOGLE_GA")?.options.map((o) => o.id)).toEqual(["3", "4"]);
  });

  it("leaves out clients that share a website with another client, in any agency", async () => {
    clients(
      [
        { id: "c1", businessName: "Brand - Tampa", website: "brand.com" },
        { id: "c2", businessName: "Brand - Denver", website: "https://www.brand.com/denver" },
        { id: "c3", businessName: "Solo", website: "solo.com" },
      ],
      [{ id: "z9", businessName: "Elsewhere", website: "solo.com" }],
    );
    gsc.mockResolvedValue([
      { id: "https://www.brand.com/", label: "https://www.brand.com/" },
      { id: "https://solo.com/", label: "https://solo.com/" },
    ]);
    ga.mockResolvedValue([{ id: "1", label: "Brand · Brand", website: "brand.com" }]);
    const r = await proposeAccountLinks("a1");
    expect(r.proposals).toEqual([]);
    expect(r.sharedSite).toBe(3);
  });

  it("never offers an id another client already has, active or not", async () => {
    clients([{ id: "c1", businessName: "Acme", website: "acme.com" }]);
    gsc.mockResolvedValue([{ id: "https://acme.com/", label: "https://acme.com/" }]);
    ga.mockResolvedValue([{ id: "7", label: "Acme · Acme", website: "acme.com" }]);
    taken([
      { service: "GOOGLE_GSC", externalId: "https://acme.com/", clientAccountId: "other" },
      { service: "GOOGLE_GA", externalId: "7", clientAccountId: "c1" },
    ]);
    const r = await proposeAccountLinks("a1");
    expect(of(r, "c1", "GOOGLE_GSC")).toBeUndefined();
    // Its own removed id may come back.
    expect(of(r, "c1", "GOOGLE_GA")?.options).toEqual([{ id: "7", label: "Acme · Acme" }]);
  });

  it("drops a property that matches two clients from both", async () => {
    clients([
      { id: "c1", businessName: "Valley Dental", website: "one.com" },
      { id: "c2", businessName: "Valley Dental", website: "two.com" },
    ]);
    ga.mockResolvedValue([{ id: "5", label: "Valley Dental · Valley Dental", website: null }]);
    expect((await proposeAccountLinks("a1")).proposals).toEqual([]);
  });

  it("skips a service the client already has an account for", async () => {
    clients([{ id: "c1", businessName: "Acme", website: "acme.com", has: ["GOOGLE_GSC"] }]);
    gsc.mockResolvedValue([{ id: "https://acme.com/", label: "https://acme.com/" }]);
    ga.mockResolvedValue([{ id: "7", label: "Acme · Acme", website: null }]);
    const r = await proposeAccountLinks("a1");
    expect(of(r, "c1", "GOOGLE_GSC")).toBeUndefined();
    expect(of(r, "c1", "GOOGLE_GA")).toBeDefined();
    expect(resolve).not.toHaveBeenCalledWith("c1", "GOOGLE_GSC");
  });

  it("reads each login once, and counts clients with no login", async () => {
    clients([
      { id: "c1", businessName: "Acme", website: "acme.com" },
      { id: "c2", businessName: "Bolt", website: "bolt.com" },
      { id: "c3", businessName: "Cog", website: "cog.com" },
    ]);
    resolve.mockImplementation(async (id: string) => {
      if (id === "c3") throw new (ClientLoginError as unknown as new (m: string) => Error)("none");
      return { kind: "GREY", credentialKey: "GREY:p1" };
    });
    const r = await proposeAccountLinks("a1");
    expect(gsc).toHaveBeenCalledTimes(1);
    expect(ga).toHaveBeenCalledTimes(1);
    expect(r.noLogin).toBe(1);
  });

  it("reports a Google error instead of throwing", async () => {
    clients([{ id: "c1", businessName: "Acme", website: "acme.com" }]);
    gsc.mockRejectedValue(new Error("Search Console sites 403: API off"));
    ga.mockResolvedValue([{ id: "7", label: "Acme · Acme", website: "acme.com" }]);
    const r = await proposeAccountLinks("a1");
    expect(r.errors).toEqual(["Search Console sites 403: API off"]);
    expect(of(r, "c1", "GOOGLE_GA")).toBeDefined();
  });
});

describe("applyAccountLinks", () => {
  beforeEach(() => {
    clients([
      { id: "c1", businessName: "Acme", website: "acme.com" },
      { id: "c2", businessName: "Bolt", website: "bolt.com" },
    ]);
    gsc.mockResolvedValue([
      { id: "https://acme.com/", label: "https://acme.com/" },
      { id: "https://bolt.com/", label: "https://bolt.com/" },
    ]);
    ga.mockResolvedValue([{ id: "7", label: "Acme · Acme", website: "acme.com" }]);
  });

  it("links only what a fresh match still offers", async () => {
    const r = await applyAccountLinks("a1", [
      { clientId: "c1", service: "GOOGLE_GSC", id: "https://acme.com/" },
      { clientId: "c1", service: "GOOGLE_GA", id: "7" },
      // Not this client's match, another agency's client, and an id Google didn't list.
      { clientId: "c1", service: "GOOGLE_GSC", id: "https://bolt.com/" },
      { clientId: "zz", service: "GOOGLE_GSC", id: "https://acme.com/" },
      { clientId: "c2", service: "GOOGLE_GA", id: "999" },
    ]);
    expect(save.mock.calls).toEqual([
      ["c1", "GOOGLE_GSC", [{ id: "https://acme.com/", label: "https://acme.com/" }]],
      ["c1", "GOOGLE_GA", [{ id: "7", label: "Acme · Acme" }]],
    ]);
    expect(r).toEqual({ linked: 2, failed: [], skipped: 3 });
  });

  it("links one account per client and service", async () => {
    const r = await applyAccountLinks("a1", [
      { clientId: "c2", service: "GOOGLE_GSC", id: "https://bolt.com/" },
      { clientId: "c2", service: "GOOGLE_GSC", id: "https://bolt.com/" },
    ]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(r.linked).toBe(1);
  });

  it("says which client couldn't be linked and carries on", async () => {
    save.mockResolvedValueOnce({ ok: false, error: "That id is on another client" });
    const r = await applyAccountLinks("a1", [
      { clientId: "c1", service: "GOOGLE_GSC", id: "https://acme.com/" },
      { clientId: "c2", service: "GOOGLE_GSC", id: "https://bolt.com/" },
    ]);
    expect(r.linked).toBe(1);
    expect(r.failed).toEqual([{ name: "Acme", error: "That id is on another client" }]);
  });
});
