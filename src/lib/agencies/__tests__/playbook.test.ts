/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { agencyPlaybookSchema, editPlaybookSection, PLAYBOOK_SECTIONS, renderPlaybook, saveAgencyPlaybook } from "../playbook";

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
  it("saveAgencyPlaybook keeps about", async () => {
    const r = await saveAgencyPlaybook("a1", { about: "Family run" }, "Bea");
    expect(r.about).toBe("Family run");
    expect(update.mock.calls[0][0].data.agentPlaybook.about).toBe("Family run");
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
    findUnique.mockResolvedValue(row({ rules: "Old", voice: "Warm" }));
    updateMany.mockResolvedValue({ count: 1 });
    await editPlaybookSection("a1", "rules", "replace", "New", "Platform team");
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
});
