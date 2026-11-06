/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findUnique: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));

import prisma from "@/lib/prisma";
import {
  HOUSE_AGENCY_ID,
  automationFeature,
  visibleToolItems,
} from "../constants";
import {
  agencyHasFeature,
  clientHasFeature,
  featureClientWhere,
  scopeAllowsFeature,
  scopedFeatures,
} from "../features";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => jest.clearAllMocks());

it("names an automation's feature", () => {
  expect(automationFeature("blog-social")).toBe("automation:blog-social");
});

describe("agencyHasFeature", () => {
  it("the house agency has everything, whatever its list says", () => {
    expect(agencyHasFeature({ kind: "HOUSE", features: [] }, "tool:content")).toBe(true);
  });

  it("a white-label agency has only its list", () => {
    const a = { kind: "WHITE_LABEL", features: ["tool:lsa"] };
    expect(agencyHasFeature(a, "tool:lsa")).toBe(true);
    expect(agencyHasFeature(a, "tool:content")).toBe(false);
  });
});

it("featureClientWhere keeps house clients and clients of agencies with the feature", () => {
  expect(featureClientWhere("tool:gbp")).toEqual({
    OR: [{ agency: { kind: "HOUSE" } }, { agency: { features: { has: "tool:gbp" } } }],
  });
});

describe("clientHasFeature", () => {
  it("is false for a missing client", async () => {
    db.clientAccount.findUnique.mockResolvedValue(null);
    expect(await clientHasFeature("c1", "tool:gbp")).toBe(false);
  });

  it("follows the client's agency", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "WHITE_LABEL", features: ["tool:gbp"] } });
    expect(await clientHasFeature("c1", "tool:gbp")).toBe(true);
    expect(await clientHasFeature("c1", "tool:lsa")).toBe(false);
  });
});

describe("scopedFeatures", () => {
  it("is null for all agencies and for the house agency", async () => {
    expect(await scopedFeatures(null)).toBeNull();
    expect(db.agency.findUnique).not.toHaveBeenCalled();
    db.agency.findUnique.mockResolvedValue({ kind: "HOUSE", features: [] });
    expect(await scopedFeatures(HOUSE_AGENCY_ID)).toBeNull();
  });

  it("is the agency's list for a white-label agency", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:lsa"] });
    expect(await scopedFeatures("a1")).toEqual(["tool:lsa"]);
  });

  it("scopeAllowsFeature follows scopedFeatures", async () => {
    expect(await scopeAllowsFeature(null, "tool:content")).toBe(true);
    db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:lsa"] });
    expect(await scopeAllowsFeature("a1", "tool:lsa")).toBe(true);
    expect(await scopeAllowsFeature("a1", "tool:content")).toBe(false);
  });
});

describe("visibleToolItems", () => {
  const items = [{ href: "/tools/lsa" }, { href: "/tools/content" }];

  it("shows everything with no limit", () => {
    expect(visibleToolItems(items, null)).toEqual(items);
  });

  it("hides tools the agency doesn't have", () => {
    expect(visibleToolItems(items, ["tool:lsa"])).toEqual([{ href: "/tools/lsa" }]);
  });
});
