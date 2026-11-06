/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findUnique: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
    agency: { findUniqueOrThrow: jest.fn() },
  },
}));

import prisma from "@/lib/prisma";
import { getAgencyForClient, getAgencyForProject } from "../agency";
import { HOUSE_AGENCY_ID } from "../constants";

const db = prisma as unknown as {
  project: { findUnique: jest.Mock };
  clientAccount: { findUnique: jest.Mock };
  agency: { findUniqueOrThrow: jest.Mock };
};

const HOUSE = { id: HOUSE_AGENCY_ID, kind: "HOUSE", name: "Magnet Marketing", brandName: "Magnet Marketing" };
const KOGAN = { id: "a1", kind: "WHITE_LABEL", name: "Kogan LLC", brandName: "Kogan LLC" };

beforeEach(() => jest.clearAllMocks());

describe("getAgencyForProject", () => {
  it("resolves a project with no client to the house agency", async () => {
    db.project.findUnique.mockResolvedValue({ clientAccount: null });
    db.agency.findUniqueOrThrow.mockResolvedValue(HOUSE);
    expect((await getAgencyForProject("p1")).id).toBe(HOUSE_AGENCY_ID);
  });

  it("resolves a client's project to the client's agency", async () => {
    db.project.findUnique.mockResolvedValue({ clientAccount: { agency: KOGAN } });
    expect(await getAgencyForProject("p1")).toEqual(KOGAN);
    expect(db.agency.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it("throws for a missing project rather than assuming the house agency", async () => {
    db.project.findUnique.mockResolvedValue(null);
    await expect(getAgencyForProject("nope")).rejects.toThrow("Project not found");
  });
});

describe("getAgencyForClient", () => {
  it("returns the client's agency", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ agency: KOGAN });
    expect(await getAgencyForClient("c1")).toEqual(KOGAN);
  });

  it("throws for a missing client", async () => {
    db.clientAccount.findUnique.mockResolvedValue(null);
    await expect(getAgencyForClient("nope")).rejects.toThrow("Client not found");
  });
});
