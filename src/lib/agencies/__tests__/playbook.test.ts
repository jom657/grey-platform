/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { agencyPlaybookSchema, editPlaybookSection, PLAYBOOK_NO_STAMP, PLAYBOOK_SECTIONS, PlaybookChangedError, renderPlaybook, saveAgencyPlaybook } from "../playbook";

const findUnique = prisma.agency.findUnique as unknown as jest.Mock;
const updateMany = prisma.agency.updateMany as unknown as jest.Mock;
const update = prisma.agency.update as unknown as jest.Mock;
const T1 = new Date("2026-12-01T00:00:00Z");
const T2 = new Date("2026-12-02T00:00:00Z");
beforeEach(() => {
  findUnique.mockReset();
  updateMany.mockReset();
  update.mockReset();
});

describe("renderPlaybook", () => {
  it("skips empties", () => {
    const out = renderPlaybook({ voice: "Warm", rules: "  ", neverDo: "Promise rankings" });
    expect(out).toBe("### House voice\nWarm\n\n### Never do\nPromise rankings");
  });
  it("returns empty string for null", () => {
    expect(renderPlaybook(null)).toBe("");
    expect(renderPlaybook({})).toBe("");
  });
});

describe("agencyPlaybookSchema", () => {
  it("rejects 4001-char rules", () => {
    expect(agencyPlaybookSchema.safeParse({ rules: "a".repeat(4001) }).success).toBe(false);
    expect(agencyPlaybookSchema.safeParse({ rules: "a".repeat(4000) }).success).toBe(true);
  });
});

describe("about section", () => {
  it("renders first under About the agency", () => {
    expect(renderPlaybook({ about: "Family run", voice: "Warm" })).toBe("### About the agency\nFamily run\n\n### House voice\nWarm");
  });
  it("lists the sections", () => {
    expect([...PLAYBOOK_SECTIONS]).toEqual(["about", "voice", "rules", "deliverableFormat", "neverDo"]);
  });
});

describe("saveAgencyPlaybook (stale-save guard)", () => {
  const row = (agentPlaybook: unknown, updatedAt = T1) => ({ agentPlaybook, updatedAt });
  const stored = { about: "Agent text", updatedAt: "2026-12-10T00:00:00.000Z", updatedBy: "Platform team" };
  const input = { about: "Mine", voice: "Warm" };

  it("a matching token saves, keeps about, and writes with the row's updatedAt", async () => {
    findUnique.mockResolvedValue(row(stored));
    updateMany.mockResolvedValue({ count: 1 });
    const r = await saveAgencyPlaybook("a1", input, "Bea", stored.updatedAt);
    expect(r.about).toBe("Mine");
    expect(updateMany.mock.calls[0][0].where).toEqual({ id: "a1", updatedAt: T1 });
    expect(updateMany.mock.calls[0][0].data.agentPlaybook).toMatchObject({ about: "Mine", voice: "Warm", updatedBy: "Bea" });
  });
  it("a stale token is refused and nothing is written", async () => {
    findUnique.mockResolvedValue(row(stored));
    await expect(saveAgencyPlaybook("a1", input, "Bea", "2026-12-01T00:00:00.000Z")).rejects.toBeInstanceOf(PlaybookChangedError);
    expect(updateMany).not.toHaveBeenCalled();
  });
  it("nothing stored yet saves with a null token", async () => {
    findUnique.mockResolvedValue(row(null));
    updateMany.mockResolvedValue({ count: 1 });
    await expect(saveAgencyPlaybook("a1", input, "Bea", null)).resolves.toMatchObject({ about: "Mine" });
  });
  it("a missing token with a stored playbook is refused", async () => {
    findUnique.mockResolvedValue(row(stored));
    await expect(saveAgencyPlaybook("a1", input, "Bea")).rejects.toBeInstanceOf(PlaybookChangedError);
    expect(updateMany).not.toHaveBeenCalled();
  });
  it("a lost race on an unrelated agency change succeeds on retry", async () => {
    findUnique.mockResolvedValueOnce(row(stored, T1)).mockResolvedValueOnce(row(stored, T2));
    updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    await expect(saveAgencyPlaybook("a1", input, "Bea", stored.updatedAt)).resolves.toBeDefined();
    expect(updateMany.mock.calls[1][0].where).toEqual({ id: "a1", updatedAt: T2 });
  });
  it("a lost race where the agent wrote is refused", async () => {
    findUnique
      .mockResolvedValueOnce(row(stored, T1))
      .mockResolvedValueOnce(row({ ...stored, about: "Agent again", updatedAt: "2026-12-11T00:00:00.000Z" }, T2));
    updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(saveAgencyPlaybook("a1", input, "Bea", stored.updatedAt)).rejects.toBeInstanceOf(PlaybookChangedError);
    expect(updateMany).toHaveBeenCalledTimes(1);
  });
  it("stored data that fails the schema may be replaced by the card", async () => {
    findUnique.mockResolvedValue(row({ rules: "a".repeat(5000) }));
    updateMany.mockResolvedValue({ count: 1 });
    await expect(saveAgencyPlaybook("a1", input, "Bea", null)).resolves.toMatchObject({ about: "Mine" });
  });
});

describe("editPlaybookSection", () => {
  const row = (agentPlaybook: unknown, updatedAt = T1) => ({ agentPlaybook, updatedAt });

  it("append joins with one blank line and leaves other sections alone", async () => {
    findUnique.mockResolvedValue(row({ about: "One", voice: "Warm" }));
    updateMany.mockResolvedValue({ count: 1 });
    const r = await editPlaybookSection("a1", "about", "append", "Two", "Platform team");
    expect(r).toMatchObject({ ok: true, length: 8 });
    const call = updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ id: "a1", updatedAt: T1 });
    expect(call.data.agentPlaybook).toMatchObject({ about: "One\n\nTwo", voice: "Warm", updatedBy: "Platform team" });
  });
  it("append to an empty section stores just the content", async () => {
    findUnique.mockResolvedValue(row(null));
    updateMany.mockResolvedValue({ count: 1 });
    await editPlaybookSection("a1", "rules", "append", "Only", "Platform team");
    expect(updateMany.mock.calls[0][0].data.agentPlaybook.rules).toBe("Only");
  });
  it("replace overwrites", async () => {
    findUnique.mockResolvedValue(row({ rules: "Old", voice: "Warm", updatedAt: "2026-12-01T00:00:00.000Z" }));
    updateMany.mockResolvedValue({ count: 1 });
    await editPlaybookSection("a1", "rules", "replace", "New", "Platform team", "2026-12-01T00:00:00.000Z");
    const pb = updateMany.mock.calls[0][0].data.agentPlaybook;
    expect(pb.rules).toBe("New");
    expect(pb.voice).toBe("Warm");
  });
  it("too long writes nothing", async () => {
    findUnique.mockResolvedValue(row({ about: "a".repeat(3990) }));
    const r = await editPlaybookSection("a1", "about", "append", "b".repeat(20), "Platform team");
    expect(r).toEqual({ ok: false, reason: "too_long", length: 4012 });
    expect(updateMany).not.toHaveBeenCalled();
  });
  it("retries once on a lost race and keeps the other edit", async () => {
    findUnique
      .mockResolvedValueOnce(row({ about: "One" }, T1))
      .mockResolvedValueOnce(row({ about: "One", voice: "Portal edit" }, T2));
    updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    const r = await editPlaybookSection("a1", "about", "append", "Two", "Platform team");
    expect(r.ok).toBe(true);
    expect(updateMany.mock.calls[1][0].where).toEqual({ id: "a1", updatedAt: T2 });
    expect(updateMany.mock.calls[1][0].data.agentPlaybook).toMatchObject({ about: "One\n\nTwo", voice: "Portal edit" });
  });
  it("two lost races is a conflict", async () => {
    findUnique.mockResolvedValue(row({ about: "One" }));
    updateMany.mockResolvedValue({ count: 0 });
    expect(await editPlaybookSection("a1", "about", "append", "Two", "x")).toEqual({ ok: false, reason: "conflict" });
    expect(updateMany).toHaveBeenCalledTimes(2);
  });
  it("a stored playbook that fails the schema is a conflict and is not overwritten", async () => {
    findUnique.mockResolvedValue(row({ rules: "a".repeat(5000) }));
    expect(await editPlaybookSection("a1", "about", "append", "Two", "x")).toEqual({ ok: false, reason: "conflict" });
    expect(updateMany).not.toHaveBeenCalled();
  });
  it("a missing agency is not_found", async () => {
    findUnique.mockResolvedValue(null);
    expect(await editPlaybookSection("a1", "about", "append", "Two", "x")).toEqual({ ok: false, reason: "not_found" });
  });

  describe("expectedUpdatedAt", () => {
    const STAMP = "2026-12-01T00:00:00.000Z";
    it("replace on a section with text and no expectedUpdatedAt is refused and writes nothing", async () => {
      findUnique.mockResolvedValue(row({ rules: "Old", updatedAt: STAMP }));
      expect(await editPlaybookSection("a1", "rules", "replace", "New", "x")).toEqual({ ok: false, reason: "needs_read" });
      expect(updateMany).not.toHaveBeenCalled();
    });
    it("a person edited after the agent read: replace is a conflict and writes nothing", async () => {
      findUnique.mockResolvedValue(row({ rules: "Person's edit", updatedAt: "2026-12-05T00:00:00.000Z" }));
      expect(await editPlaybookSection("a1", "rules", "replace", "New", "x", STAMP)).toEqual({ ok: false, reason: "conflict" });
      expect(updateMany).not.toHaveBeenCalled();
    });
    it("a matching value lets replace write", async () => {
      findUnique.mockResolvedValue(row({ rules: "Old", updatedAt: STAMP }));
      updateMany.mockResolvedValue({ count: 1 });
      expect(await editPlaybookSection("a1", "rules", "replace", "New", "x", STAMP)).toMatchObject({ ok: true });
      expect(updateMany.mock.calls[0][0].data.agentPlaybook.rules).toBe("New");
    });
    it("append without it works, and a stale value on append is a conflict", async () => {
      findUnique.mockResolvedValue(row({ about: "One", updatedAt: STAMP }));
      updateMany.mockResolvedValue({ count: 1 });
      expect(await editPlaybookSection("a1", "about", "append", "Two", "x")).toMatchObject({ ok: true });
      updateMany.mockClear();
      expect(await editPlaybookSection("a1", "about", "append", "Two", "x", "2026-11-01T00:00:00.000Z")).toEqual({ ok: false, reason: "conflict" });
      expect(updateMany).not.toHaveBeenCalled();
    });
    it("replace on an empty section works without it", async () => {
      findUnique.mockResolvedValue(row({ about: "One", updatedAt: STAMP }));
      updateMany.mockResolvedValue({ count: 1 });
      expect(await editPlaybookSection("a1", "rules", "replace", "New", "x")).toMatchObject({ ok: true });
    });
    it("a stored playbook with no updatedAt is replaced by passing PLAYBOOK_NO_STAMP", async () => {
      findUnique.mockResolvedValue(row({ rules: "Old" }));
      updateMany.mockResolvedValue({ count: 1 });
      expect(await editPlaybookSection("a1", "rules", "replace", "New", "x")).toEqual({ ok: false, reason: "needs_read" });
      expect(await editPlaybookSection("a1", "rules", "replace", "New", "x", PLAYBOOK_NO_STAMP)).toMatchObject({ ok: true });
    });
    it("a lost race re-checks the stamp against the re-read playbook", async () => {
      findUnique
        .mockResolvedValueOnce(row({ rules: "Old", updatedAt: STAMP }, T1))
        .mockResolvedValueOnce(row({ rules: "Person", updatedAt: "2026-12-06T00:00:00.000Z" }, T2));
      updateMany.mockResolvedValueOnce({ count: 0 });
      expect(await editPlaybookSection("a1", "rules", "replace", "New", "x", STAMP)).toEqual({ ok: false, reason: "conflict" });
      expect(updateMany).toHaveBeenCalledTimes(1);
    });
  });
});
