/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { lsaAutomationConfig: { findUnique: jest.fn(), upsert: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { saveLsaConfig, LSA_AGENCY_FIELDS, LSA_TEAM_FIELDS } from "../config-write";

const db = prisma as unknown as { lsaAutomationConfig: { findUnique: jest.Mock; upsert: jest.Mock } };
const stored = (row: object | null) => db.lsaAutomationConfig.findUnique.mockResolvedValue(row);
const upsertArg = () => db.lsaAutomationConfig.upsert.mock.calls[0][0];

beforeEach(() => jest.clearAllMocks());

describe("saveLsaConfig", () => {
  it("a partial save keeps team-only fields", async () => {
    stored({ callTranscription: true, portalSyncEnabled: true, initialTemplate: "Hi" });
    const r = await saveLsaConfig(
      "123",
      { replyInstructions: "Be brief", callTranscription: false } as never,
      LSA_AGENCY_FIELDS,
    );
    expect(r).toEqual({ ok: true });
    expect(upsertArg().update).toEqual({ replyInstructions: "Be brief" });
  });
  it("omitted keys are not written even for the team", async () => {
    stored({ initialTemplate: "Hi" });
    await saveLsaConfig("123", { alertsEnabled: true }, LSA_TEAM_FIELDS);
    expect(upsertArg().update).toEqual({ alertsEnabled: true });
  });
  it("the team may set team-only fields", async () => {
    stored({ initialTemplate: "Hi" });
    await saveLsaConfig("123", { callTranscription: true }, LSA_TEAM_FIELDS);
    expect(upsertArg().update).toEqual({ callTranscription: true });
  });
  it("creating needs an initial template", async () => {
    stored(null);
    const r = await saveLsaConfig("123", { replyInstructions: "x" }, LSA_AGENCY_FIELDS);
    expect(r).toEqual({ error: "An initial reply template is required" });
    expect(db.lsaAutomationConfig.upsert).not.toHaveBeenCalled();
  });
  it("creating writes defaults for the rest", async () => {
    stored(null);
    await saveLsaConfig("123", { initialTemplate: " Hello " }, LSA_AGENCY_FIELDS);
    const c = upsertArg().create;
    expect(c.lsaCustomerId).toBe("123");
    expect(c.initialTemplate).toBe("Hello");
  });
  it("rejects an invalid value", async () => {
    stored({ initialTemplate: "Hi" });
    const r = await saveLsaConfig("123", { sensitivity: 500 }, LSA_AGENCY_FIELDS);
    expect("error" in r).toBe(true);
  });
  it("the agency list has no team-only fields", () => {
    for (const k of ["portalSyncEnabled", "callTranscription", "rateMessageAnalysis", "rateCallAnalysis"]) {
      expect(LSA_AGENCY_FIELDS).not.toContain(k);
      expect(LSA_TEAM_FIELDS).toContain(k);
    }
  });
});
