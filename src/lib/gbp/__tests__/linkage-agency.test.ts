/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn(), findMany: jest.fn() },
    agency: { findMany: jest.fn(async () => []) },
  },
}));
jest.mock("../api", () => ({ listLocations: jest.fn() }));

import prisma from "@/lib/prisma";
import { AgencyConnectionError } from "@/lib/agencies/connections";
import { listLocations } from "../api";
import { getClientGbpLocationNames, getClientGbpLocations, resolveGbpLinkage } from "../linkage";

const find = prisma.clientAccount.findUnique as jest.Mock;
const findMany = prisma.clientAccount.findMany as jest.Mock;
const agencies = prisma.agency.findMany as jest.Mock;
const locations = listLocations as jest.Mock;

const LOC = { name: "accounts/1/locations/9", title: "Example" };

function whiteLabel(features: string[]) {
  find.mockResolvedValue({
    gbpLocationIds: "9",
    agency: { id: "a1", kind: "WHITE_LABEL", features },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  locations.mockResolvedValue([LOC]);
  agencies.mockResolvedValue([]);
  findMany.mockResolvedValue([]);
});

describe("getClientGbpLocations", () => {
  it("a white-label client with the feature and a login gets its agency's locations", async () => {
    whiteLabel(["tool:gbp"]);
    expect(await getClientGbpLocationNames("c1")).toEqual([LOC.name]);
    expect(locations).toHaveBeenCalledWith(false, "a1");
  });

  it("a white-label client without tool:gbp gets none, and Google isn't called", async () => {
    whiteLabel([]);
    expect(await getClientGbpLocations("c1")).toEqual([]);
    expect(locations).not.toHaveBeenCalled();
  });

  it("a white-label client with no login gets none", async () => {
    whiteLabel(["tool:gbp"]);
    locations.mockRejectedValue(new AgencyConnectionError("GOOGLE_GBP", "K"));
    expect(await getClientGbpLocations("c1")).toEqual([]);
  });

  it("another failure still surfaces, as it does for house clients", async () => {
    whiteLabel(["tool:gbp"]);
    locations.mockRejectedValue(new Error("GBP GET 500"));
    await expect(getClientGbpLocations("c1")).rejects.toThrow("500");
  });

  it("still resolves a house client's locations on our login", async () => {
    find.mockResolvedValue({ gbpLocationIds: "9", agency: { id: "h", kind: "HOUSE", features: [] } });
    expect(await getClientGbpLocationNames("c1")).toEqual([LOC.name]);
    expect(locations).toHaveBeenCalledWith();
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
    findMany.mockImplementation(async ({ where }: { where: { agency?: unknown; agencyId?: string } }) =>
      where.agencyId === "a1"
        ? [{ id: "kogan-client", gbpLocationIds: "7" }]
        : [{ id: "house-client", gbpLocationIds: "9,7" }],
    );
    const r = await resolveGbpLinkage();
    expect(r.ownerByLocation.get(AGENCY_LOC.name)).toBe("kogan-client");
    expect(r.locationsByClient.get("house-client")).toEqual([LOC.name]);
  });

  it("the house pass only considers house clients", async () => {
    await resolveGbpLinkage();
    expect(findMany.mock.calls[0][0].where).toMatchObject({ agency: { kind: "HOUSE" } });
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
      findMany.mockImplementation(async ({ where }: { where: { agencyId?: string } }) =>
        where.agencyId === "g1"
          ? [{ id: "ga-client", gbpLocationIds: "51" }]
          : where.agencyId === "g2"
            ? [{ id: "gb-client", gbpLocationIds: "52" }]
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
