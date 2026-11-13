// SEO Autopilot MCP tools — the sidecar agent's only interface to a scan. The
// agent drafts; MagnetOS detected the candidates and validates every draft.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildSeoRunContext, submitSeoFixes, SeoSubmitError, type SubmitItem } from "@/lib/seo-autopilot/submit";
import { featureBlockFor } from "@/lib/agencies/features";
import { automationFeature } from "@/lib/agencies/constants";
import { SEO_AUTOPILOT_KEY } from "@/lib/seo-autopilot/constants";

// A white-label agency must have SEO fixes (the tool or the automation) on.
const blocked = (clientAccountId: string) =>
  featureBlockFor(clientAccountId, ["tool:seo-fixes", automationFeature(SEO_AUTOPILOT_KEY)], "SEO fixes");

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const err = (message: string) => ({ content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true });
const CLIENT = z.string().describe("ClientAccount id (the run's clientAccountId)");
const SCAN = z.string().describe("The run's scanId");

const titleMeta = z.object({
  title: z.string().describe("Recommended SEO title, ≤ 60 characters, main search term first"),
  metaDescription: z.string().describe("Recommended meta description, 120–160 characters"),
  altTitle: z.string(),
  altMetaDescription: z.string(),
  why: z.string().describe("One sentence for the team: why this should win more clicks"),
});
const schema = z.object({
  jsonLd: z.record(z.string(), z.unknown()).describe("The full JSON-LD object (with @context)"),
  notes: z.string().describe("Short note for the team (placement, what it covers)"),
  missingFacts: z.array(z.string()).describe("Facts left out because the client context doesn't state them (e.g. opening hours)"),
});
const refresh = z.object({
  diagnosis: z.string(),
  changes: z.array(z.string()),
  sections: z.array(z.object({ heading: z.string(), html: z.string().describe("Simple HTML: p, h3, ul/ol/li, strong, em, a, table") })),
  dateAdvice: z.enum(["update-published", "update-modified", "keep"]),
  rewriteInstead: z.boolean().describe("True when over half the page is stale: recommend a new page instead of section rewrites"),
  changesMade: z.array(z.object({ section: z.string(), change: z.string() })),
});

/** Registers the `seo_fix_*` tools. Called once from `buildServer()` in `src/app/api/mcp/route.ts`. */
export function registerSeoFixTools(server: McpServer) {
  server.tool(
    "seo_fix_run_context",
    "SEO Autopilot: this scan's candidates to draft (title/meta, schema, refresh) with their GSC evidence and current page values, the client's services, cities, facts (only these may go into schema), Brain context and recent skip reasons.",
    { clientAccountId: CLIENT, scanId: SCAN },
    async ({ clientAccountId, scanId }) => {
      try {
        const block = await blocked(clientAccountId);
        if (block) return err(block);
        return ok(await buildSeoRunContext(clientAccountId, scanId));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  server.tool(
    "seo_fix_submit",
    "SEO Autopilot: submit drafts once, one item per candidate key, with titleMeta, schema or refresh matching the candidate type. If it returns errors, fix only those items and submit again once.",
    {
      clientAccountId: CLIENT,
      scanId: SCAN,
      items: z.array(
        z.object({
          key: z.string().describe("The candidate's key from seo_fix_run_context"),
          titleMeta: titleMeta.optional(),
          schema: schema.optional(),
          refresh: refresh.optional(),
        })
      ),
    },
    async ({ clientAccountId, scanId, items }) => {
      try {
        const block = await blocked(clientAccountId);
        if (block) return err(block);
        return ok(await submitSeoFixes(clientAccountId, scanId, items as SubmitItem[]));
      } catch (e) {
        if (e instanceof SeoSubmitError)
          return err(
            `Some drafts failed MagnetOS's checks. Fix only these items and submit again.\n${e.errors
              .map((x) => `- ${x.key}: ${x.errors.join("; ")}`)
              .join("\n")}`
          );
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );
}
