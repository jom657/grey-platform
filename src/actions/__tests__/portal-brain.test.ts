const portalAuth = jest.fn();
const agencyUserName = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, agencyUserName }));
const findFirst = jest.fn();
const findMany = jest.fn();
const update = jest.fn();
const updateMany = jest.fn();
const tenant = { clientAccount: { findFirst, findMany, update, updateMany } };
const tenantDb = jest.fn<typeof tenant, [string]>(() => tenant);
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));
const revalidatePath = jest.fn();
jest.mock("next/cache", () => ({ revalidatePath }));

// Fills are gated by the agency's agent feature and monthly cap (covered in portal-brain-fill-gate.test.ts).
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/agency-agents/usage", () => ({ agentRunCapBlock: jest.fn(), recordAgentRun: jest.fn() }));

const draftFacts = jest.fn();
jest.mock("@/lib/clients/brain-fill", () => ({
  ...jest.requireActual("@/lib/clients/brain-fill"),
  draftBrainFromFacts: (...a: unknown[]) => draftFacts(...a),
}));

// The bulk fill calls the sidecar inside brain-fill, so mock the sidecar itself too.
const runSidecarPrompt = jest.fn();
jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: (...a: unknown[]) => runSidecarPrompt(...a) }));
jest.mock("@/lib/agents/skills/sidecar-request", () => ({ sidecarConfigured: () => true }));

import { getPortalClientBrain, updatePortalClientBrain } from "../portal-brain";
import { TEAM_READ_ONLY } from "@/lib/portal/write-guard";
import type { ClientBrain } from "@/lib/clients/brain";

const staffB = { viewer: "agency", userId: "uB", agencyId: "B", agencyRole: "STAFF", canWrite: true };
// A team MEMBER working in agency B's portal: reads, never writes.
const memberInB = { viewer: "team", userId: "m1", agencyId: "B", teamRole: "MEMBER", canWrite: false };
const AT = "2026-12-01T00:00:00.000Z";

function stored(): ClientBrain {
  return {
    version: 2,
    core: { businessSnapshot: "Plumber in Austin", voiceTone: "friendly" },
    extended: {},
    marketing: {},
    credentials: "wifi: secret123",
    legacy: "old blob",
    updatedAt: AT,
    sectionMeta: { businessSnapshot: { at: AT, by: "Team Person" } },
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.requireMock("@/lib/prisma").default.agency.findUnique.mockResolvedValue({ kind: "HOUSE", features: [] });
  jest.requireMock("@/lib/agency-agents/usage").agentRunCapBlock.mockResolvedValue(null);
  jest.requireMock("@/lib/agency-agents/usage").recordAgentRun.mockResolvedValue(undefined);
  tenantDb.mockImplementation(() => tenant);
  portalAuth.mockResolvedValue(staffB);
  agencyUserName.mockResolvedValue("Sam Agency");
  findFirst.mockResolvedValue({ id: "cB", brain: stored(), aiContext: null });
  update.mockResolvedValue({});
  updateMany.mockResolvedValue({ count: 1 });
});

describe("getPortalClientBrain", () => {
  it("returns the brain without the credentials and legacy keys", async () => {
    const { brain } = await getPortalClientBrain("cB");
    expect("credentials" in brain).toBe(false);
    expect("legacy" in brain).toBe(false);
    expect(brain.core.businessSnapshot).toBe("Plumber in Austin");
    expect(tenantDb).toHaveBeenCalledWith("B");
  });

  it("replaces team email addresses in sectionMeta.by with 'Platform team'", async () => {
    const s = stored();
    s.sectionMeta = {
      businessSnapshot: { at: AT, by: "jom@team.test" },
      voiceTone: { at: AT, by: "Sam Agency" },
    };
    findFirst.mockResolvedValue({ id: "cB", brain: s, aiContext: null });
    const { brain } = await getPortalClientBrain("cB");
    expect(brain.sectionMeta?.businessSnapshot.by).toBe("Platform team");
    expect(brain.sectionMeta?.voiceTone.by).toBe("Sam Agency");
    expect(JSON.stringify(brain)).not.toContain("@");
  });

  it("refuses another agency's client", async () => {
    findFirst.mockResolvedValue(null);
    await expect(getPortalClientBrain("cA")).rejects.toThrow("Forbidden");
  });

  it("falls back to the migrated aiContext when no valid brain is stored", async () => {
    findFirst.mockResolvedValue({ id: "cB", brain: null, aiContext: "Some old notes" });
    const { brain } = await getPortalClientBrain("cB");
    expect("credentials" in brain).toBe(false);
    expect(brain.version).toBeGreaterThanOrEqual(1);
  });

  it("needs a portal session", async () => {
    portalAuth.mockResolvedValue(null);
    await expect(getPortalClientBrain("cB")).rejects.toThrow();
  });
});

describe("updatePortalClientBrain", () => {
  const edit = (over: Partial<ClientBrain> = {}): ClientBrain => ({
    version: 2,
    core: { businessSnapshot: "Plumber in Austin", voiceTone: "bold" },
    extended: {},
    marketing: {},
    ...over,
  });

  it("keeps stored credentials and legacy, whatever the input says", async () => {
    const r = await updatePortalClientBrain("cB", edit({ credentials: "x", legacy: "forged" }), AT);
    expect(r).toEqual({ ok: true });
    const data = update.mock.calls[0][0].data;
    expect(update.mock.calls[0][0].where).toEqual({ id: "cB" });
    expect(data.brain.credentials).toBe("wifi: secret123");
    expect(data.brain.legacy).toBe("old blob");
    expect(data.aiContext).not.toContain("secret123");
  });

  it("keeps stored credentials when the input omits them", async () => {
    await updatePortalClientBrain("cB", edit(), AT);
    expect(update.mock.calls[0][0].data.brain.credentials).toBe("wifi: secret123");
  });

  it("ignores forged sectionMeta and updatedAt: stamps only what changed, as the agency user", async () => {
    const forged = edit({
      updatedAt: "1999-01-01T00:00:00.000Z",
      sectionMeta: {
        businessSnapshot: { at: "2030-01-01T00:00:00.000Z", by: "Jom (forged)" },
        voiceTone: { at: AT, by: "Jom (forged)" },
      },
    });
    const r = await updatePortalClientBrain("cB", forged, AT);
    expect(r).toEqual({ ok: true });
    const meta = update.mock.calls[0][0].data.brain.sectionMeta;
    expect(meta.businessSnapshot).toEqual({ at: AT, by: "Team Person" });
    expect(meta.voiceTone.by).toBe("Sam Agency");
    expect(JSON.stringify(meta)).not.toContain("forged");
    expect(update.mock.calls[0][0].data.brain.updatedAt).not.toBe("1999-01-01T00:00:00.000Z");
  });

  it("never stamps an email: no name falls back to 'Agency staff'", async () => {
    agencyUserName.mockResolvedValue(null);
    await updatePortalClientBrain("cB", edit(), AT);
    expect(update.mock.calls[0][0].data.brain.sectionMeta.voiceTone.by).toBe("Agency staff");
    agencyUserName.mockRejectedValue(new Error("db down"));
    await updatePortalClientBrain("cB", edit({ core: { businessSnapshot: "Plumber in Austin", voiceTone: "calm" } }), AT);
    expect(update.mock.calls[1][0].data.brain.sectionMeta.voiceTone.by).toBe("Agency staff");
  });

  it("refuses a stale expectedUpdatedAt", async () => {
    const r = await updatePortalClientBrain("cB", edit(), "2020-01-01T00:00:00.000Z");
    expect(r).toEqual({ error: "This Brain changed. Reload to see the latest." });
    expect(update).not.toHaveBeenCalled();
  });

  it("treats null expectedUpdatedAt as stale when the stored brain has an updatedAt", async () => {
    const r = await updatePortalClientBrain("cB", edit(), null);
    expect(r).toEqual({ error: "This Brain changed. Reload to see the latest." });
    expect(update).not.toHaveBeenCalled();
  });

  it("allows null expectedUpdatedAt when the stored brain has no updatedAt", async () => {
    const s = stored();
    delete s.updatedAt;
    findFirst.mockResolvedValue({ id: "cB", brain: s, aiContext: null });
    const r = await updatePortalClientBrain("cB", edit(), null);
    expect(r).toEqual({ ok: true });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("refuses to save over a stored brain that fails the schema, and writes nothing", async () => {
    findFirst.mockResolvedValue({ id: "cB", brain: { version: 9, junk: true, credentials: "wifi: secret123" }, aiContext: null });
    const r = await updatePortalClientBrain("cB", edit(), null);
    expect(r).toEqual({ error: "This Brain needs a team fix before it can be edited." });
    expect(update).not.toHaveBeenCalled();
  });

  it("a null stored brain still falls back to aiContext", async () => {
    findFirst.mockResolvedValue({ id: "cB", brain: null, aiContext: "Old notes" });
    const r = await updatePortalClientBrain("cB", edit(), null);
    expect(r).toEqual({ ok: true });
    expect(update.mock.calls[0][0].data.brain.legacy).toBe("Old notes");
  });

  it("refuses another agency's client and writes nothing", async () => {
    findFirst.mockResolvedValue(null);
    await expect(updatePortalClientBrain("cA", edit(), AT)).rejects.toThrow("Forbidden");
    expect(update).not.toHaveBeenCalled();
  });

  it("a team MEMBER (read-only) cannot save", async () => {
    portalAuth.mockResolvedValue(memberInB);
    await expect(updatePortalClientBrain("cB", edit(), AT)).resolves.toEqual({ error: TEAM_READ_ONLY });
    expect(update).not.toHaveBeenCalled();
  });

  it("rejects invalid input", async () => {
    const r = await updatePortalClientBrain("cB", { nope: true } as unknown as ClientBrain, AT);
    expect(r).toEqual({ error: "Invalid Brain data." });
    expect(update).not.toHaveBeenCalled();
  });

  it("revalidates the client page", async () => {
    await updatePortalClientBrain("cB", edit(), AT);
    expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/cB");
  });
});

describe("draftPortalClientBrainFromWebsite", () => {
  it("is Forbidden for another agency's client and never calls the sidecar", async () => {
    const { draftPortalClientBrainFromWebsite } = await import("../portal-brain");
    findFirst.mockResolvedValue(null);
    await expect(draftPortalClientBrainFromWebsite("cA")).rejects.toThrow("Forbidden");
    expect(tenantDb).toHaveBeenCalledWith("B");
    expect(draftFacts).not.toHaveBeenCalled();
  });

  it("refuses a team MEMBER", async () => {
    const { draftPortalClientBrainFromWebsite } = await import("../portal-brain");
    portalAuth.mockResolvedValue(memberInB);
    await expect(draftPortalClientBrainFromWebsite("cB")).resolves.toEqual({ error: TEAM_READ_ONLY });
    expect(draftFacts).not.toHaveBeenCalled();
  });

  it("returns the draft for an owned client and saves nothing", async () => {
    const { draftPortalClientBrainFromWebsite } = await import("../portal-brain");
    findFirst.mockResolvedValue({ id: "cB", businessName: "Acme", website: "acme.test", serviceArea: null });
    draftFacts.mockResolvedValue({ serviceAreas: ["Austin"] });
    await expect(draftPortalClientBrainFromWebsite("cB")).resolves.toEqual({ draft: { serviceAreas: ["Austin"] } });
    expect(draftFacts).toHaveBeenCalledWith(
      { businessName: "Acme", website: "acme.test", serviceArea: null },
      { clientAccountId: "cB", agencyId: "B" },
    );
    expect(update).not.toHaveBeenCalled();
  });

  it("returns our own messages and hides other failure text", async () => {
    const { draftPortalClientBrainFromWebsite } = await import("../portal-brain");
    findFirst.mockResolvedValue({ id: "cB", businessName: "Acme", website: null, serviceArea: null });
    // No website: refused before the sidecar (and before the run is counted).
    await expect(draftPortalClientBrainFromWebsite("cB")).resolves.toEqual({ error: "Add the client's website first." });
    expect(draftFacts).not.toHaveBeenCalled();
    findFirst.mockResolvedValue({ id: "cB", businessName: "Acme", website: "acme.test", serviceArea: null });
    draftFacts.mockRejectedValueOnce(new Error("Client not found"));
    await expect(draftPortalClientBrainFromWebsite("cB")).resolves.toEqual({ error: "Client not found" });
    draftFacts.mockRejectedValueOnce(new Error("sidecar 502 at http://internal:9000"));
    await expect(draftPortalClientBrainFromWebsite("cB")).resolves.toEqual({
      error: "Couldn't draft from the website. Fill it in by hand.",
    });
  });
});

describe("fillPortalClientBrainsFromWebsite", () => {
  it("portal bulk skips another agency's client and never calls the sidecar for it", async () => {
    const { fillPortalClientBrainsFromWebsite } = await import("../portal-brain");
    // The agency owns cB only; cA belongs to agency A.
    findMany.mockResolvedValue([{ id: "cB" }]);
    findFirst.mockImplementation(async ({ where }: { where: { id: string } }) =>
      where.id === "cB" ? { id: "cB", businessName: "Acme", website: "acme.test", serviceArea: null, brain: null, aiContext: null } : null
    );
    runSidecarPrompt.mockResolvedValue(JSON.stringify({ serviceAreas: ["Austin"] }));
    const res = await fillPortalClientBrainsFromWebsite(["cA", "cB"]);
    expect(res).toEqual({ filled: ["cB"], skipped: [{ id: "cA", reason: "Not your client" }] });
    expect(tenantDb).toHaveBeenCalledWith("B");
    expect(runSidecarPrompt).toHaveBeenCalledTimes(1);
    expect(runSidecarPrompt.mock.calls[0][0].prompt).toContain("Acme");
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0][0].where).toMatchObject({ id: "cB" });
  });

  it("refuses a team MEMBER", async () => {
    const { fillPortalClientBrainsFromWebsite } = await import("../portal-brain");
    portalAuth.mockResolvedValue(memberInB);
    await expect(fillPortalClientBrainsFromWebsite(["cB"])).resolves.toEqual({ error: TEAM_READ_ONLY });
    expect(runSidecarPrompt).not.toHaveBeenCalled();
  });
});

describe("updatePortalClientBrain clears review flags (R12)", () => {
  it("drops needsReview from every stored sectionMeta entry on save, keeping by/at/source", async () => {
    const s = stored();
    s.sectionMeta = {
      businessSnapshot: { at: AT, by: "Team Person", source: "website", needsReview: true },
      voiceTone: { at: AT, by: "Team Person", source: "website", needsReview: true },
    };
    findFirst.mockResolvedValue({ id: "cB", brain: s, aiContext: null });
    const input = { ...stored(), core: { ...stored().core, voiceTone: "bold" } };
    await expect(updatePortalClientBrain("cB", input, AT)).resolves.toEqual({ ok: true });
    const saved = update.mock.calls[0][0].data.brain as ClientBrain;
    expect(saved.sectionMeta?.businessSnapshot).toEqual({ at: AT, by: "Team Person", source: "website" });
    expect(saved.sectionMeta?.voiceTone?.needsReview).toBeUndefined();
  });
});
