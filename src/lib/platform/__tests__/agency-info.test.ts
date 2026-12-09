/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { getAgencyFeatures } from "../agency-info";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => jest.clearAllMocks());

describe("getAgencyFeatures", () => {
  it("is the house agency's stored list, with no wildcard", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "HOUSE", features: ["tool:gbp"] });
    expect(await getAgencyFeatures("agency_magnet")).toEqual(["tool:gbp"]);
  });

  it("is a white-label agency's stored list", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:lsa"] });
    expect(await getAgencyFeatures("a1")).toEqual(["tool:lsa"]);
  });

  it("is empty for a missing agency", async () => {
    db.agency.findUnique.mockResolvedValue(null);
    expect(await getAgencyFeatures("missing")).toEqual([]);
  });
});
