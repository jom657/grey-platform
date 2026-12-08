/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: jest.fn(), update: jest.fn() } },
}));

import { agencyPlaybookSchema, renderPlaybook } from "../playbook";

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
