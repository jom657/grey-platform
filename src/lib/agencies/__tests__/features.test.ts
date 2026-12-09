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
  missingLoginFor,
  visibleAgentItems,
  visibleToolItems,
} from "../constants";
import {
  agencyHasFeature,
  clientHasFeature,
  featureBlockFor,
  featureClientWhere,
  scopeAllowsFeature,
  scopeIsWhiteLabel,
  scopedFeatures,
} from "../features";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => jest.clearAllMocks());

it("names an automation's feature", () => {
  expect(automationFeature("blog-social")).toBe("automation:blog-social");
});

describe("agencyHasFeature", () => {
  it("the house agency has only its stored list, like any agency", () => {
    expect(agencyHasFeature({ kind: "HOUSE", features: [] }, "tool:gbp")).toBe(false);
    expect(agencyHasFeature({ kind: "HOUSE", features: ["tool:gbp"] }, "tool:gbp")).toBe(true);
  });

  it("a white-label agency has only its list", () => {
    const a = { kind: "WHITE_LABEL", features: ["tool:lsa"] };
    expect(agencyHasFeature(a, "tool:lsa")).toBe(true);
    expect(agencyHasFeature(a, "tool:content")).toBe(false);
  });
});

it("featureClientWhere includes Magnet clients once the key is stored", () => {
  expect(featureClientWhere("automation:blog-social")).toEqual({
    agency: { features: { has: "automation:blog-social" } },
  });
  expect(featureClientWhere("tool:gbp")).toEqual({ agency: { features: { has: "tool:gbp" } } });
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

describe("featureBlockFor", () => {
  it("blocks a house client whose agency doesn't have the feature stored", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "HOUSE", name: "Magnet", features: [] } });
    expect(await featureBlockFor("c1", ["tool:content"], "Content")).toEqual(expect.any(String));
    db.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "HOUSE", name: "Magnet", features: ["tool:content"] } });
    expect(await featureBlockFor("c1", ["tool:content"], "Content")).toBeNull();
  });

  it("is null when the agency has any of the features", async () => {
    db.clientAccount.findUnique.mockResolvedValue({
      agency: { kind: "WHITE_LABEL", name: "Kogan LLC", features: ["automation:blog-social"] },
    });
    expect(await featureBlockFor("c1", ["tool:content", "automation:blog-social"], "Content")).toBeNull();
  });

  it("names the agency and the feature when it has none of them", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ agency: { kind: "WHITE_LABEL", name: "Kogan LLC", features: ["tool:lsa"] } });
    expect(await featureBlockFor("c1", ["tool:content", "automation:blog-social"], "Content")).toBe(
      "Kogan LLC doesn't have Content turned on, so this can't run for its clients. An admin can turn it on in Settings → Agencies.",
    );
  });

  it("refuses a missing client", async () => {
    db.clientAccount.findUnique.mockResolvedValue(null);
    expect(await featureBlockFor("c1", ["tool:content"], "Content")).toBe("Client not found");
  });
});

describe("scopedFeatures", () => {
  it("is null for all agencies", async () => {
    expect(await scopedFeatures(null)).toBeNull();
    expect(db.agency.findUnique).not.toHaveBeenCalled();
  });

  it("is Magnet's stored list for the house agency", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "HOUSE", features: ["tool:gbp"] });
    expect(await scopedFeatures(HOUSE_AGENCY_ID)).toEqual(["tool:gbp"]);
  });

  it("scopeAllowsFeature on the house agency follows its stored list", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "HOUSE", features: ["tool:gbp"] });
    expect(await scopeAllowsFeature(HOUSE_AGENCY_ID, "tool:gbp")).toBe(true);
    expect(await scopeAllowsFeature(HOUSE_AGENCY_ID, "tool:content")).toBe(false);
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

describe("visibleAgentItems", () => {
  const items = [{ href: "/agents" }, { href: "/automations" }, { href: "/agents/skills" }];

  it("shows everything with no limit", () => {
    expect(visibleAgentItems(items, null)).toEqual(items);
  });

  it("leaves only Automations for an agency with an automation on", () => {
    expect(visibleAgentItems(items, ["tool:lsa", "automation:blog-social"])).toEqual([{ href: "/automations" }]);
  });

  it("leaves nothing for an agency with no automation on", () => {
    expect(visibleAgentItems(items, ["tool:lsa", "tool:gbp"])).toEqual([]);
  });
});

describe("missingLoginFor", () => {
  it("names the login a tool needs when it isn't working", () => {
    expect(missingLoginFor("tool:lsa", [])).toBe("Google Ads manager account");
    expect(missingLoginFor("tool:gbp", ["GOOGLE_ADS"])).toBe("Google Business Profile login");
  });

  it("is null once that login works", () => {
    expect(missingLoginFor("tool:lsa", ["GOOGLE_ADS"])).toBeNull();
    expect(missingLoginFor("tool:gbp", ["GOOGLE_GBP"])).toBeNull();
  });

  it("is null for features that need no agency login", () => {
    expect(missingLoginFor("tool:content", [])).toBeNull();
    expect(missingLoginFor("automation:blog-social", [])).toBeNull();
  });
});

describe("scopeIsWhiteLabel", () => {
  it("is false for all agencies and for the house agency", async () => {
    expect(await scopeIsWhiteLabel(null)).toBe(false);
    db.agency.findUnique.mockResolvedValue({ kind: "HOUSE", features: [] });
    expect(await scopeIsWhiteLabel(HOUSE_AGENCY_ID)).toBe(false);
  });

  it("is true for a white-label agency, even one with no features", async () => {
    db.agency.findUnique.mockResolvedValue({ kind: "WHITE_LABEL", features: [] });
    expect(await scopeIsWhiteLabel("a1")).toBe(true);
  });
});
