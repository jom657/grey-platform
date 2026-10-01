jest.mock("@/lib/blog/context", () => ({ buildBlogContext: jest.fn() }));
jest.mock("@/lib/blog/submit", () => ({ submitBlogPost: jest.fn() }));
jest.mock("@/lib/blog/research/submit", () => ({ submitKeywordResearch: jest.fn() }));

import { buildBlogContext } from "@/lib/blog/context";
import { submitBlogPost } from "@/lib/blog/submit";
import { registerBlogTools } from "@/lib/blog/mcp-tools";

type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;
const tools: Record<string, Handler> = {};
const server = { tool: (name: string, _d: string, _s: unknown, h: Handler) => (tools[name] = h) };
registerBlogTools(server as never);

it("registers the three tools", () => {
  expect(Object.keys(tools).sort()).toEqual(["blog_research_submit", "blog_run_context", "blog_submit"]);
});

it("blog_run_context returns the context JSON", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValue({ blocked: "NOT_DUE" });
  const r = await tools.blog_run_context({ clientAccountId: "cla" });
  expect(JSON.parse(r.content[0].text)).toEqual({ blocked: "NOT_DUE" });
});

it("blog_submit maps errors to isError", async () => {
  (submitBlogPost as jest.Mock).mockRejectedValue(new Error("title must be 1-60 characters"));
  const r = await tools.blog_submit({ clientAccountId: "cla" });
  expect(r.isError).toBe(true);
  expect(r.content[0].text).toMatch(/title/);
});
