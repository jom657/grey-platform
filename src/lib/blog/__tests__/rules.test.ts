jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { automationRuleVersion: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { buildImprovePrompt, cleanImproved, normalizeRules, saveHouseRules } from "@/lib/blog/rules";
import { lineDiff } from "@/lib/blog/line-diff";

const db = prisma as unknown as {
  automationRuleVersion: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock };
};

beforeEach(() => jest.clearAllMocks());

it("skips a save when the text is unchanged (ignoring line endings and trailing spaces)", async () => {
  db.automationRuleVersion.findFirst.mockResolvedValue({ body: "- Be local\n- Cite prices" });
  const r = await saveHouseRules({ body: "- Be local  \r\n- Cite prices\n", source: "UI" });
  expect(r.changed).toBe(false);
  expect(db.automationRuleVersion.create).not.toHaveBeenCalled();
});

it("saves a new version with who and how", async () => {
  db.automationRuleVersion.findFirst.mockResolvedValue(null);
  db.automationRuleVersion.create.mockResolvedValue({ id: "v1" });
  await saveHouseRules({ body: " - New rule ", source: "MCP", note: " via discord ", user: { id: "u1", name: "Bryce" } });
  expect(db.automationRuleVersion.create).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        automationKey: "blog-social",
        body: "- New rule",
        source: "MCP",
        note: "via discord",
        createdById: "u1",
        createdByName: "Bryce",
      }),
    })
  );
});

it("rejects rules over the size limit", async () => {
  db.automationRuleVersion.findFirst.mockResolvedValue(null);
  await expect(saveHouseRules({ body: "x".repeat(8001), source: "UI" })).rejects.toThrow(/limited to 8000/);
});

it("improve prompt carries the current rules, the idea, the process and the fixed checks", () => {
  const p = buildImprovePrompt({ current: "- Be local", idea: "add price ranges", process: "STEP 1. Call blog_run_context." });
  expect(p).toContain("## CURRENT RULES\n- Be local");
  expect(p).toContain("## IDEA\nadd price ranges");
  expect(p).toContain("STEP 1. Call blog_run_context.");
  expect(p).toMatch(/800-2200 words/);
  expect(buildImprovePrompt({ current: "", idea: "x", process: "" })).toContain("(none yet)");
});

it("cleans a fenced reply", () => {
  expect(cleanImproved("```markdown\n- A\n- B  \n```")).toBe("- A\n- B");
  expect(normalizeRules("\n- A\r\n")).toBe("- A");
});

it("line diff marks added and removed lines", () => {
  expect(lineDiff("- A\n- B\n- C", "- A\n- C\n- D")).toEqual([
    { kind: "same", text: "- A" },
    { kind: "del", text: "- B" },
    { kind: "same", text: "- C" },
    { kind: "add", text: "- D" },
  ]);
  expect(lineDiff("", "- New")).toEqual([{ kind: "add", text: "- New" }]);
});
