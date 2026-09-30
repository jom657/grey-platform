// Blog & Social MCP tools — the sidecar agent writes; MagnetOS validates,
// stores and publishes (WordPress + channel connectors).

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildBlogContext } from "@/lib/blog/context";
import { submitBlogPost, type BlogSubmitInput } from "@/lib/blog/submit";

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const err = (message: string) => ({ content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true });
const errOf = (e: unknown) => err(e instanceof Error ? e.message : String(e));
const CLIENT = z.string().describe("ClientAccount id (the run's clientAccountId)");
const CHANNEL_TEXT = z.string().optional();

/** Registers the `blog_*` tools. Called once from `buildServer()` in `src/app/api/mcp/route.ts`. */
export function registerBlogTools(server: McpServer) {
  server.tool(
    "blog_run_context",
    "Blog & Social: the client's site, services, areas, the topic (queued by the team, or keyword suggestions), recent posts to avoid repeating and to link to, photos you can use, and the social channels to write for. 'blocked' = NOT_DUE (stop) or a setup problem.",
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
    "blog_submit",
    "Blog & Social: submit this run's blog post once. MagnetOS validates it (fix what it lists and resubmit on error), stores it, and publishes it to WordPress + the social channels now or after approval. Returns the headline.",
    {
      clientAccountId: CLIENT,
      topicId: z.string().nullable().optional().describe("The queued topic's id, when the context gave one"),
      keyword: z.string(),
      title: z.string().describe("At most 60 characters"),
      slug: z.string(),
      metaDescription: z.string().describe("50-155 characters"),
      html: z
        .string()
        .describe("800-1500 words; h2/h3/p/ul/ol/li/strong/em/a/blockquote only; at least 2 links to the client's own site"),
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
