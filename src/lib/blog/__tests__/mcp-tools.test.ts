jest.mock("@/lib/blog/context", () => ({ buildBlogContext: jest.fn() }));
jest.mock("@/lib/blog/submit", () => ({ submitBlogPost: jest.fn() }));
jest.mock("@/lib/blog/research/submit", () => ({ submitKeywordResearch: jest.fn() }));
jest.mock("@/lib/blog/rules", () => ({
  RULES_MAX_CHARS: 8000,
  getHouseRules: jest.fn(),
  listRuleVersions: jest.fn(),
  saveHouseRules: jest.fn(),
}));

jest.mock("@/lib/agencies/features", () => ({ featureBlockFor: jest.fn().mockResolvedValue(null) }));

import { featureBlockFor } from "@/lib/agencies/features";
import { buildBlogContext } from "@/lib/blog/context";
import { submitBlogPost } from "@/lib/blog/submit";
import { getHouseRules, saveHouseRules } from "@/lib/blog/rules";
import { registerBlogTools } from "@/lib/blog/mcp-tools";

type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;
const tools: Record<string, Handler> = {};
const server = { tool: (name: string, _d: string, _s: unknown, h: Handler) => (tools[name] = h) };
registerBlogTools(server as never, { createdBy: { id: "u1", name: "Bryce" } });

beforeEach(() => {
  (buildBlogContext as jest.Mock).mockClear();
  (submitBlogPost as jest.Mock).mockClear();
});

it("registers the tools", () => {
  expect(Object.keys(tools).sort()).toEqual([
    "blog_photo_preview",
    "blog_research_submit",
    "blog_rules_get",
    "blog_rules_update",
    "blog_run_context",
    "blog_submit",
  ]);
});

it("blog_run_context returns the context JSON with the house rules", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValue({ blocked: "NOT_DUE" });
  (getHouseRules as jest.Mock).mockResolvedValue("");
  const r = await tools.blog_run_context({ clientAccountId: "cla" });
  expect(JSON.parse(r.content[0].text)).toEqual({ blocked: "NOT_DUE", houseRules: null });
  (getHouseRules as jest.Mock).mockResolvedValue("- Be local");
  const r2 = await tools.blog_run_context({ clientAccountId: "cla" });
  expect(JSON.parse(r2.content[0].text).houseRules).toBe("- Be local");
});

it("blog_rules_update saves an MCP version attributed to the key's owner", async () => {
  (saveHouseRules as jest.Mock).mockResolvedValue({ changed: true, version: { createdAt: "2026-10-03" } });
  const r = await tools.blog_rules_update({ rules: "- New", note: "from discord" });
  expect(saveHouseRules).toHaveBeenCalledWith({
    body: "- New",
    source: "MCP",
    note: "from discord",
    user: { id: "u1", name: "Bryce (via Claude)" },
  });
  expect(JSON.parse(r.content[0].text).saved).toBe(true);
});

it("client tools refuse a client whose agency doesn't have Content", async () => {
  (featureBlockFor as jest.Mock).mockResolvedValue("Kogan LLC doesn't have Content turned on");
  for (const name of ["blog_run_context", "blog_photo_preview", "blog_research_submit", "blog_submit"]) {
    const r = await tools[name]({ clientAccountId: "cla", driveFileId: "f", candidates: [] });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Content");
  }
  expect(buildBlogContext).not.toHaveBeenCalled();
  expect(submitBlogPost).not.toHaveBeenCalled();
  expect(featureBlockFor).toHaveBeenCalledWith("cla", ["tool:content", "automation:blog-social"], "Content");
  (featureBlockFor as jest.Mock).mockResolvedValue(null);
});

it("blog_submit maps errors to isError", async () => {
  (submitBlogPost as jest.Mock).mockRejectedValue(new Error("title must be 1-60 characters"));
  const r = await tools.blog_submit({ clientAccountId: "cla" });
  expect(r.isError).toBe(true);
  expect(r.content[0].text).toMatch(/title/);
});
