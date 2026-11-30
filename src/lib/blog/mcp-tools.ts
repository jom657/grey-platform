// Blog & Social MCP tools — the sidecar agent writes; MagnetOS validates,
// stores and publishes (WordPress + channel connectors).

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { buildBlogContext, blogPhotos } from "@/lib/blog/context";
import { fetchPreview } from "@/lib/photos/drive";
import { GRAPHIC_TEMPLATES } from "@/lib/blog/media";
import { submitBlogPost, type BlogSubmitInput } from "@/lib/blog/submit";
import { submitKeywordResearch, type ResearchCandidate } from "@/lib/blog/research/submit";
import { getHouseRules, listRuleVersions, saveHouseRules, RULES_MAX_CHARS } from "@/lib/blog/rules";
import { featureBlockFor } from "@/lib/agencies/features";
import { automationFeature } from "@/lib/agencies/constants";
import { BLOG_AUTOMATION_KEY } from "@/lib/blog/constants";

// A white-label agency must have Content (the tool or the automation) on.
const blocked = (clientAccountId: string) =>
  featureBlockFor(clientAccountId, ["tool:content", automationFeature(BLOG_AUTOMATION_KEY)], "Content");

/** The calling API key (from the MCP route), for attributing rule changes. */
type ApiKeyDetails = { createdBy: { id: string; name: string | null } };

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const err = (message: string) => ({ content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true });
const errOf = (e: unknown) => err(e instanceof Error ? e.message : String(e));
const CLIENT = z.string().describe("ClientAccount id (the run's clientAccountId)");
const CHANNEL_TEXT = z.string().optional();

/** Registers the `blog_*` tools. Called once from `buildServer()` in `src/app/api/mcp/route.ts`. */
export function registerBlogTools(server: McpServer, apiKey?: ApiKeyDetails) {
  server.tool(
    "blog_run_context",
    "Blog & Social: tells you the run's mode. RESEARCH = propose keywords (client services, areas, location, GSC near-ranking queries, published keywords, last rejection note, site pages) then call blog_research_submit. WRITE = the approved topic (keyword, angle, SERP score, People Also Ask, AI Overview), site pages (internal links must use these or recentPosts), recent posts, phone, photos, then blog_submit. postKind LOCAL (WRITE, topic null) = one area: local.area, local.service, local.facts (reviews / photos / GSC queries that mention it), recentLocalPosts; send localFacts with blog_submit. 'blocked' = NOT_DUE / AWAITING_KEYWORD_APPROVAL (stop) or a setup problem.",
    { clientAccountId: CLIENT },
    async ({ clientAccountId }) => {
      try {
        const block = await blocked(clientAccountId);
        if (block) return err(block);
        const [ctx, rules] = await Promise.all([buildBlogContext(clientAccountId), getHouseRules()]);
        return ok({ ...ctx, houseRules: rules || null });
      } catch (e) {
        return errOf(e);
      }
    }
  );

  server.tool(
    "blog_photo_preview",
    "Blog & Social, WRITE mode: look at one of blog_run_context.photos before using it (featured image or in the body). Photos with source \"client\" are NOT vetted: never use one that shows a face, a house number, a license plate, a street sign or anything that identifies a customer, or that isn't the client's work.",
    {
      clientAccountId: CLIENT,
      driveFileId: z.string().describe("A photo's driveFileId from blog_run_context.photos"),
      size: z.union([z.literal(1024), z.literal(2048)]).optional().describe("Long edge in px (default 1024)"),
    },
    async ({ clientAccountId, driveFileId, size = 1024 }) => {
      try {
        const block = await blocked(clientAccountId);
        if (block) return err(block);
        const photoCfg = await prisma.photoAutomationConfig.findUnique({ where: { clientAccountId } });
        const photos = await blogPhotos(clientAccountId, photoCfg);
        if (!photos.some((p) => p.driveFileId === driveFileId)) return err("Not one of this client's blog photos");
        const img = await fetchPreview(driveFileId, size, { clientAccountId });
        return { content: [{ type: "image" as const, data: img.toString("base64"), mimeType: "image/jpeg" }] };
      } catch (e) {
        return errOf(e);
      }
    }
  );

  // House rules: the team lead's rules for the writer (also edited in Automations →
  // Blog & Social → Settings). For a person asking to change the rules, never for a blog run.
  server.tool(
    "blog_rules_get",
    "Blog & Social house rules: the team's own rules the blog writer follows on every run, on top of the fixed process. Returns the current rules (markdown) and the recent version history.",
    {},
    async () => {
      try {
        const [rules, versions] = await Promise.all([getHouseRules(), listRuleVersions(10)]);
        return ok({
          rules,
          versions: versions.map((v) => ({ at: v.createdAt, by: v.createdByName, source: v.source, note: v.note })),
        });
      } catch (e) {
        return errOf(e);
      }
    }
  );

  server.tool(
    "blog_rules_update",
    "Blog & Social: replace the house rules with a new full version (only when a person asks you to change them; never during a blog run). Read them first with blog_rules_get and send the COMPLETE new text, not a diff: short markdown bullets, specific and checkable. Rules can't change the tool steps, the allowed HTML or the app's checks (800-2200 words, Short answer block, 3+ H2, FAQ, meta 120-160, real internal links, no dashes). Saved as a new version the team can restore.",
    {
      rules: z.string().describe(`The complete new house rules, at most ${RULES_MAX_CHARS} characters`),
      note: z.string().optional().describe("One line: what changed and why"),
    },
    async ({ rules, note }) => {
      try {
        const user = apiKey ? { id: apiKey.createdBy.id, name: `${apiKey.createdBy.name ?? "Agent"} (via Claude)` } : null;
        const r = await saveHouseRules({ body: rules, source: "MCP", note, user });
        return ok(r.changed ? { saved: true, at: r.version?.createdAt } : { saved: false, reason: "Same as the current rules" });
      } catch (e) {
        return errOf(e);
      }
    }
  );

  server.tool(
    "blog_research_submit",
    "Blog & Social, RESEARCH mode (kw-weakness-finder): send 10-15 long-tail candidate keywords, best first, each with a real working headline and the client service it supports (one of blog_run_context.services, exactly; keywords that fit none are refused). The app scores each against the live Google top 10 (forums/social/directories/weak titles/small sites) and assigns Tier 1/Tier 2/Skip + content angle. When research.autoPick is true (a blog run) it picks the keyword, queues it and returns `picked`: call blog_run_context again and WRITE. Otherwise the list waits for the team's APPROVE: stop.",
    {
      clientAccountId: CLIENT,
      candidates: z
        .array(
          z.object({
            keyword: z.string(),
            workingTitle: z.string().describe("A real headline, 10-90 characters"),
            service: z.string().describe("One of blog_run_context.services, spelled as listed"),
          })
        )
        .describe("10-15 distinct long-tail keywords"),
      notes: z.string().optional().describe("How you chose the candidates (sources, what you excluded and why)"),
    },
    async (args) => {
      try {
        const block = await blocked(args.clientAccountId);
        if (block) return err(block);
        const r = await submitKeywordResearch(args as { clientAccountId: string; candidates: ResearchCandidate[]; notes?: string });
        return ok({ headline: r.headline, picked: r.picked, table: r.table, summary: r.summary });
      } catch (e) {
        return errOf(e);
      }
    }
  );

  server.tool(
    "blog_submit",
    "Blog & Social: submit this run's blog post once. The app validates it (fix what it lists and resubmit on error), stores it, and publishes it to WordPress + the social channels now or after approval. Returns the headline.",
    {
      clientAccountId: CLIENT,
      topicId: z.string().nullable().optional().describe("The queued topic's id, when the context gave one (never on a LOCAL post)"),
      keyword: z.string(),
      title: z.string().describe("At most 60 characters"),
      slug: z.string(),
      metaDescription: z.string().describe("120-160 characters"),
      doc: z
        .object({
          promise: z.string().describe("The article's promise as a heading (intro panel), 10-100 chars"),
          dek: z.string().describe("Intro panel copy: 2-6 sentences. Relatable scene, reassurance, what this post covers"),
          blocks: z
            .array(
              z
                .object({
                  type: z.enum(["section", "h3", "prose", "list", "table", "callout", "steps", "faq", "review", "media", "also_read"]),
                })
                .passthrough()
            )
            .describe(
              "The body in order. Shapes: section {heading, paragraphs[]} (an H2; the last one is \"Bottom Line\") · h3 {heading} · " +
                "prose {paragraphs[]} (copy continuing after an image/list, never an empty heading) · list {items[], ordered?} · " +
                "table {head[], rows[][], note?} · callout {kind: \"key\" (dark, max 1) | \"note\" (max 3), label, html} · " +
                "steps {heading, items[{title, body}]} · faq {heading?, items[{q, a}]} (optional, 3-6) · review {reviewId} (from context.reviews, max 2) · " +
                "media {n} (media[n-1]) · also_read {url} (from recentPosts, exactly 3). Inline HTML allowed: strong, em, a[href], br."
            ),
          disclaimer: z.string().describe("Written to this topic: the specific risk, when to stop, who to call. Not boilerplate"),
          cta: z.object({ headline: z.string().describe("Closing panel headline, 5-60 chars"), body: z.string().describe("One or two sentences") }),
          relatedServices: z.array(z.string()).optional().describe("Up to 4 service page URLs from sitePages"),
          relatedPosts: z.array(z.string()).optional().describe("Up to 6 post URLs from recentPosts for the Related Reading cards"),
        })
        .optional()
        .describe("The post as the agency blog template config. The app renders the design in the client's brand colours."),
      html: z
        .string()
        .optional()
        .describe(
          "LEGACY, do not use: send `doc` instead. (Old raw-HTML body: Short answer opener, 3+ h2, FAQ, <p>[media:N]</p> markers.)"
        ),
      media: z
        .array(
          z.union([
            z.object({
              kind: z.literal("photo"),
              driveFileId: z.string().describe("A photo from blog_run_context.photos (not the one used as the featured image)"),
              alt: z.string().describe("5-125 chars: what the photo shows, with the service and city when true"),
              caption: z.string().optional(),
            }),
            z.object({
              kind: z.literal("graphic"),
              template: z.enum(GRAPHIC_TEMPLATES),
              title: z.string().describe("3-70 chars, the graphic's heading"),
              items: z.array(z.string()).optional().describe("checklist / steps: 3-7 short lines (max 80 chars)"),
              rows: z
                .array(z.object({ label: z.string(), values: z.array(z.string()) }))
                .optional()
                .describe("cost_range: 1-6 rows, values [\"$150 to $350\"]. comparison: 2-6 rows, values [colA, colB]"),
              columns: z.array(z.string()).optional().describe("comparison: the 2 column headings"),
              note: z.string().optional().describe("Small footer line, e.g. \"Typical Phoenix ranges, not a quote\""),
              alt: z.string().describe("5-125 chars describing the graphic"),
              caption: z.string().optional(),
            }),
            z.object({
              kind: z.literal("video"),
              youtubeId: z.string().describe("One of blog_run_context.videos (the client's own channel)"),
              title: z.string().optional(),
              caption: z.string().optional(),
            }),
          ])
        )
        .optional()
        .describe(
          "In-body media, at most 4 photos + graphics and 1 video. Each one is placed once with a { type: \"media\", n } block in doc.blocks (n = its position here, from 1)."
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
      localFacts: z
        .array(
          z.object({
            type: z.enum(["review", "photo", "gsc", "research"]),
            ref: z
              .string()
              .optional()
              .describe("review: its id; photo: its driveFileId; gsc: the exact query (all from local.facts)"),
            text: z.string().describe("The fact in one sentence, 10-300 characters"),
            sourceUrl: z.string().optional().describe("research facts only: the https page you opened that states it"),
          })
        )
        .optional()
        .describe(
          'LOCAL posts only (postKind "LOCAL"): at least 2 local facts the post rests on, at least one a review / photo / gsc fact from local.facts ' +
            "(unless local.requireDataFact is false). Never invent one."
        ),
    },
    async (args) => {
      try {
        const block = await blocked(args.clientAccountId);
        if (block) return err(block);
        return ok(await submitBlogPost(args as BlogSubmitInput));
      } catch (e) {
        return errOf(e);
      }
    }
  );
}
