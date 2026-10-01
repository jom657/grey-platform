// Blog & Social MCP tools — the sidecar agent writes; MagnetOS validates,
// stores and publishes (WordPress + channel connectors).

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildBlogContext } from "@/lib/blog/context";
import { submitBlogPost, type BlogSubmitInput } from "@/lib/blog/submit";
import { submitKeywordResearch, type ResearchCandidate } from "@/lib/blog/research/submit";

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const err = (message: string) => ({ content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true });
const errOf = (e: unknown) => err(e instanceof Error ? e.message : String(e));
const CLIENT = z.string().describe("ClientAccount id (the run's clientAccountId)");
const CHANNEL_TEXT = z.string().optional();

/** Registers the `blog_*` tools. Called once from `buildServer()` in `src/app/api/mcp/route.ts`. */
export function registerBlogTools(server: McpServer) {
  server.tool(
    "blog_run_context",
    "Blog & Social: tells you the run's mode. RESEARCH = propose keywords (client services, areas, location, GSC near-ranking queries, published keywords, last rejection note, site pages) then call blog_research_submit. WRITE = the approved topic (keyword, angle, SERP score, People Also Ask, AI Overview), site pages (internal links must use these or recentPosts), recent posts, phone, photos, then blog_submit. 'blocked' = NOT_DUE / AWAITING_KEYWORD_APPROVAL (stop) or a setup problem.",
    { clientAccountId: CLIENT },
    async ({ clientAccountId }) => {
      try {
        return ok(await buildBlogContext(clientAccountId));
      } catch (e) {
        return errOf(e);
      }
    }
  );

  server.tool(
    "blog_research_submit",
    "Blog & Social, RESEARCH mode (kw-weakness-finder): send 10-15 long-tail candidate keywords, best first, each with a real working headline. MagnetOS scores each against the live Google top 10 (forums/social/directories/weak titles/small sites) and assigns Tier 1/Tier 2/Skip + content angle. When research.autoPick is true (a blog run) it picks the keyword, queues it and returns `picked`: call blog_run_context again and WRITE. Otherwise the list waits for the team's APPROVE.",
    {
      clientAccountId: CLIENT,
      candidates: z
        .array(z.object({ keyword: z.string(), workingTitle: z.string().describe("A real headline, 10-90 characters") }))
        .describe("10-15 distinct long-tail keywords"),
      notes: z.string().optional().describe("How you chose the candidates (sources, what you excluded and why)"),
    },
    async (args) => {
      try {
        const r = await submitKeywordResearch(args as { clientAccountId: string; candidates: ResearchCandidate[]; notes?: string });
        return ok({ headline: r.headline, picked: r.picked, table: r.table, summary: r.summary });
      } catch (e) {
        return errOf(e);
      }
    }
  );

  server.tool(
    "blog_submit",
    "Blog & Social: submit this run's blog post once. MagnetOS validates it (fix what it lists and resubmit on error), stores it, and publishes it to WordPress + the social channels now or after approval. Returns the headline.",
    {
      clientAccountId: CLIENT,
      topicId: z.string().nullable().optional().describe("The queued topic's id, when the context gave one"),
      keyword: z.string(),
      title: z.string().describe("At most 60 characters"),
      slug: z.string(),
      metaDescription: z.string().describe("120-160 characters"),
      html: z
        .string()
        .describe(
          "800-2200 words; opens with <p><strong>Short answer:</strong> ...</p>; at least 3 h2; an FAQ of at least 3 h3 questions; " +
            "tags h2/h3/p/ul/ol/li/strong/em/a/blockquote/table/thead/tbody/tr/th/td only; at least 2 links to real pages on the client's site"
        ),
      image: z
        .union([
          z.object({ driveFileId: z.string() }),
          z.object({ generate: z.string().describe("Photo-realistic image prompt, no text or logos") }),
        ])
        .nullable(),
      social: z.object({
        GBP: CHANNEL_TEXT,
        FACEBOOK: CHANNEL_TEXT,
        INSTAGRAM: CHANNEL_TEXT,
        LINKEDIN: CHANNEL_TEXT,
        X: CHANNEL_TEXT,
        PINTEREST: CHANNEL_TEXT,
      }),
      notes: z
        .string()
        .optional()
        .describe(
          "For the reviewer only, never published (markdown ok): the post's role (and why not the head term if a page already owns it), " +
            "cannibalization check, facts used and where each came from, claims deliberately left out, anything to verify before publishing"
        ),
    },
    async (args) => {
      try {
        return ok(await submitBlogPost(args as BlogSubmitInput));
      } catch (e) {
        return errOf(e);
      }
    }
  );
}
