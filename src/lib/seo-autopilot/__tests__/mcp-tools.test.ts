jest.mock("@/lib/seo-autopilot/submit", () => {
  class SeoSubmitError extends Error {
    errors: { key: string; errors: string[] }[];
    constructor(errors: { key: string; errors: string[] }[]) {
      super("Some drafts failed MagnetOS's checks");
      this.errors = errors;
    }
  }
  return { buildSeoRunContext: jest.fn(), submitSeoFixes: jest.fn(), SeoSubmitError };
});

jest.mock("@/lib/agencies/features", () => ({ featureBlockFor: jest.fn().mockResolvedValue(null) }));

import { registerSeoFixTools } from "@/lib/seo-autopilot/mcp-tools";
import { featureBlockFor } from "@/lib/agencies/features";
import { submitSeoFixes, SeoSubmitError, buildSeoRunContext } from "@/lib/seo-autopilot/submit";

type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;
const tools = new Map<string, Handler>();
registerSeoFixTools({ tool: (name: string, _d: string, _s: unknown, h: Handler) => tools.set(name, h) } as never);

beforeEach(() => jest.clearAllMocks());

test("registers both tools", () => {
  expect([...tools.keys()]).toEqual(["seo_fix_run_context", "seo_fix_submit"]);
});

test("run context returns JSON", async () => {
  (buildSeoRunContext as jest.Mock).mockResolvedValue({ scanId: "s", candidates: [] });
  const r = await tools.get("seo_fix_run_context")!({ clientAccountId: "c1", scanId: "s" });
  expect(JSON.parse(r.content[0].text)).toEqual({ scanId: "s", candidates: [] });
});

test("both tools refuse a client whose agency doesn't have SEO fixes", async () => {
  (featureBlockFor as jest.Mock).mockResolvedValueOnce("Kogan LLC doesn't have SEO fixes turned on").mockResolvedValueOnce("Kogan LLC doesn't have SEO fixes turned on");
  const a = await tools.get("seo_fix_run_context")!({ clientAccountId: "c1", scanId: "s" });
  const b = await tools.get("seo_fix_submit")!({ clientAccountId: "c1", scanId: "s", items: [] });
  expect(a.isError).toBe(true);
  expect(b.isError).toBe(true);
  expect(a.content[0].text).toContain("SEO fixes");
  expect(buildSeoRunContext).not.toHaveBeenCalled();
  expect(submitSeoFixes).not.toHaveBeenCalled();
  expect(featureBlockFor).toHaveBeenCalledWith("c1", ["tool:seo-fixes", "automation:seo-autopilot"], "SEO fixes");
});

test("submit errors list each failing key", async () => {
  (submitSeoFixes as jest.Mock).mockRejectedValue(new SeoSubmitError([{ key: "TITLE_META:x", errors: ["Title is 70 characters (max 60)"] }]));
  const r = await tools.get("seo_fix_submit")!({ clientAccountId: "c1", scanId: "s", items: [] });
  expect(r.isError).toBe(true);
  expect(r.content[0].text).toContain("TITLE_META:x: Title is 70 characters (max 60)");
});
