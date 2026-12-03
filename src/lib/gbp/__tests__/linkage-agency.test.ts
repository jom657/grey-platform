/**
 * @jest-environment node
 */
// B3: a client's GBP ids come from ClientDataSourceId and are matched against what
// its resolved login (resolveClientLogin: own → agency's → grey) can see.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findMany: jest.fn(async () => []) } },
}));
jest.mock("@/lib/platform/data-source-ids", () => ({ clientExternalIds: jest.fn(), externalIdsByClient: jest.fn() }));
jest.mock("@/lib/platform/client-login", () => {
  class ClientLoginError extends Error {
    constructor(public code: string) {
      super(code);
    }
  }
  return { ClientLoginError };
});
jest.mock("../api", () => ({ listLocations: jest.fn(), listClientLocations: jest.fn() }));

import prisma from "@/lib/prisma";
import { ClientLoginError } from "@/lib/platform/client-login";
import { clientExternalIds, externalIdsByClient } from "@/lib/platform/data-source-ids";
import { listClientLocations, listLocations } from "../api";
import { getClientGbpLocationNames, getClientGbpLocations, resolveGbpLinkage } from "../linkage";

const clientIds = clientExternalIds as jest.Mock;
const byClient = externalIdsByClient as jest.Mock;
const agencies = prisma.agency.findMany as jest.Mock;
const locations = listLocations as jest.Mock;
const clientLocations = listClientLocations as jest.Mock;

const LOC = { name: "accounts/1/locations/9", title: "Example" };
const OTHER = { name: "accounts/1/locations/8", title: "Another agency's client" };

/** ClientIds rows in the shape externalIdsByClient returns. */
const rows = (list: [string, string, string[]][]) =>
  list.map(([clientAccountId, agencyId, ids]) => ({ clientAccountId, agencyId, ids }));

beforeEach(() => {
  jest.clearAllMocks();
  locations.mockResolvedValue([LOC]);
  clientLocations.mockResolvedValue([LOC, OTHER]);
  clientIds.mockResolvedValue(["9"]);
  agencies.mockResolvedValue([]);
  byClient.mockResolvedValue([]);
});

describe("getClientGbpLocations", () => {
  it("a client's ids (ClientDataSourceId) matched against its resolved login's locations", async () => {
    expect(await getClientGbpLocationNames("c1")).toEqual([LOC.name]);
    expect(clientIds).toHaveBeenCalledWith("c1", "GOOGLE_GBP");
    expect(clientLocations).toHaveBeenCalledWith("c1");
  });

  it("never returns a location its login can see but another client owns", async () => {
    expect((await getClientGbpLocations("c1")).map((l) => l.name)).not.toContain(OTHER.name);
  });

  it("no ids: none, and Google isn't called", async () => {
    clientIds.mockResolvedValue([]);
    expect(await getClientGbpLocations("c1")).toEqual([]);
    expect(clientLocations).not.toHaveBeenCalled();
  });

  it.each(["feature_off", "not_connected", "broken"])("no usable login (%s) gets none", async (code) => {
    clientLocations.mockRejectedValue(new ClientLoginError(code as "broken", "GOOGLE_GBP"));
    expect(await getClientGbpLocations("c1")).toEqual([]);
  });

  it("another failure still surfaces", async () => {
    clientLocations.mockRejectedValue(new Error("GBP GET 500"));
    await expect(getClientGbpLocations("c1")).rejects.toThrow("500");
  });

  it("Magnet's clients run the same path (no house branch)", async () => {
    await getClientGbpLocationNames("c_magnet");
    expect(clientLocations).toHaveBeenCalledWith("c_magnet");
    expect(locations).not.toHaveBeenCalled();
  });
});

describe("resolveGbpLinkage", () => {
  const AGENCY_LOC = { name: "accounts/2/locations/7", title: "Kogan client" };

  beforeEach(() => {
    agencies.mockResolvedValue([{ id: "a1" }]);
    locations.mockImplementation(async (_force?: boolean, agencyId?: string) =>
      agencyId === "a1" ? [AGENCY_LOC] : [LOC],
    );
  });

  it("merges agencies and records whose login found each location", async () => {
    const r = await resolveGbpLinkage();
    expect(r.locations.map((l) => l.name)).toEqual([LOC.name, AGENCY_LOC.name]);
    expect(r.agencyByLocation.get(LOC.name)).toBeNull();
    expect(r.agencyByLocation.get(AGENCY_LOC.name)).toBe("a1");
  });

  it("only looks at agencies with the feature and a working login", async () => {
    await resolveGbpLinkage();
    expect(agencies.mock.calls[0][0].where).toEqual({
      kind: "WHITE_LABEL",
      features: { has: "tool:gbp" },
      connections: { some: { service: "GOOGLE_GBP", status: "CONNECTED" } },
    });
  });

  it("a location is only matched to clients of the agency whose login found it", async () => {
    byClient.mockImplementation(async (_service: string, where: { agency?: unknown; agencyId?: string }) =>
      where.agencyId === "a1"
        ? rows([["kogan-client", "a1", ["7"]]])
        : rows([["house-client", "agency_magnet", ["9", "7"]]]),
    );
    const r = await resolveGbpLinkage();
    expect(r.ownerByLocation.get(AGENCY_LOC.name)).toBe("kogan-client");
    expect(r.locationsByClient.get("house-client")).toEqual([LOC.name]);
  });

  it("the house pass only considers house clients, and reads ids from ClientDataSourceId", async () => {
    await resolveGbpLinkage();
    expect(byClient.mock.calls[0]).toEqual(["GOOGLE_GBP", { agency: { kind: "HOUSE" } }]);
  });

  describe("agencies on the platform grey account (no GBP login of their own)", () => {
    const G1 = { name: "accounts/5/locations/51", title: "Grey A client" };
    const G2 = { name: "accounts/5/locations/52", title: "Grey B client" };
    const G3 = { name: "accounts/5/locations/53", title: "Nobody's" };

    beforeEach(() => {
      agencies.mockImplementation(async ({ where }: { where: { connections: object } }) =>
        "none" in where.connections ? [{ id: "g1" }, { id: "g2" }] : [{ id: "a1" }],
      );
      locations.mockImplementation(async (_force?: boolean, agencyId?: string) =>
        agencyId === "a1" ? [AGENCY_LOC] : agencyId ? [G1, G2, G3] : [LOC],
      );
      byClient.mockImplementation(async (_service: string, where: { agencyId?: string }) =>
        where.agencyId === "g1"
          ? rows([["ga-client", "g1", ["51"]]])
          : where.agencyId === "g2"
            ? rows([["gb-client", "g2", ["52"]]])
            : [],
      );
    });

    it("asks for agencies with the feature and no GBP connection row", async () => {
      await resolveGbpLinkage();
      expect(agencies.mock.calls.map((c) => c[0].where)).toContainEqual({
        kind: "WHITE_LABEL",
        features: { has: "tool:gbp" },
        connections: { none: { service: "GOOGLE_GBP" } },
      });
    });

    it("each grey location goes to the agency whose client claims it; unclaimed ones are left out", async () => {
      const r = await resolveGbpLinkage();
      expect(r.agencyByLocation.get(G1.name)).toBe("g1");
      expect(r.agencyByLocation.get(G2.name)).toBe("g2");
      expect(r.ownerByLocation.get(G1.name)).toBe("ga-client");
      expect(r.ownerByLocation.get(G2.name)).toBe("gb-client");
      expect(r.agencyByLocation.has(G3.name)).toBe(false);
      expect(r.locations.map((l) => l.name)).not.toContain(G3.name);
    });

    it("lists the grey account once, not once per agency", async () => {
      await resolveGbpLinkage();
      const greyCalls = locations.mock.calls.filter((c) => c[1] === "g1" || c[1] === "g2");
      expect(greyCalls).toHaveLength(1);
    });

    it("grey account not connected: those agencies are skipped, the rest still resolve", async () => {
      locations.mockImplementation(async (_force?: boolean, agencyId?: string) => {
        if (agencyId === "g1" || agencyId === "g2") throw new Error("not connected");
        return agencyId === "a1" ? [AGENCY_LOC] : [LOC];
      });
      const r = await resolveGbpLinkage();
      expect(r.locations.map((l) => l.name)).toEqual([LOC.name, AGENCY_LOC.name]);
    });
  });

  it("one failing agency doesn't break the rest", async () => {
    locations.mockImplementation(async (_force?: boolean, agencyId?: string) => {
      if (agencyId === "a1") throw new Error("boom");
      return [LOC];
    });
    const r = await resolveGbpLinkage();
    expect(r.locations).toEqual([LOC]);
  });
});
