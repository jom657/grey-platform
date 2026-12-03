// Photo Optimization MCP tools — the sidecar agent's only interface to a
// client's photos. The agent judges (looks, rejects, scores, writes copy);
// MagnetOS does every file operation and all publishing.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildRunContext, type RunContext } from "@/lib/photos/context";
import { fetchPreview } from "@/lib/photos/drive";
import { dHash } from "@/lib/photos/image";
import { findDuplicate } from "@/lib/photos/compare";
import { submitPhotoBatch } from "@/lib/photos/submit";
import { featureBlockFor } from "@/lib/agencies/features";
import { automationFeature } from "@/lib/agencies/constants";
import { PHOTO_AUTOMATION_KEY } from "@/lib/photos/constants";

// A white-label agency must have Photos (the tool or the automation) on.
const blocked = (clientAccountId: string) =>
  featureBlockFor(clientAccountId, ["tool:photos", automationFeature(PHOTO_AUTOMATION_KEY)], "Photos");

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const err = (message: string) => ({ content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true });
const errOf = (e: unknown) => err(e instanceof Error ? e.message : String(e));
const CLIENT = z.string().describe("ClientAccount id (the run's clientAccountId)");
const SCORE = z.number().int().min(1).max(10);

// photo_preview runs once or twice per candidate. Rebuilding the context each time
// re-walks every Drive folder, so previews reuse the run's context for a while.
// (photo_submit always builds fresh, so stale data can't be stored.)
const PREVIEW_CTX_TTL_MS = 10 * 60_000;
const previewCtx = new Map<string, { at: number; ctx: RunContext }>();

export async function contextForPreview(clientAccountId: string, now = Date.now()): Promise<RunContext> {
  const hit = previewCtx.get(clientAccountId);
  if (hit && now - hit.at < PREVIEW_CTX_TTL_MS) return hit.ctx;
  const ctx = await buildRunContext(clientAccountId);
  previewCtx.set(clientAccountId, { at: now, ctx });
  return ctx;
}

/** Registers the `photo_*` tools. Called once from `buildServer()` in `src/app/api/mcp/route.ts`. */
export function registerPhotoTools(server: McpServer) {
  server.tool(
    "photo_run_context",
    "Photo Optimization: the client's services (the jobs they perform), locations + defaultCity, per-run limit, and the NEW Drive photos to judge this run (held photos include their earlier score). 'blocked' explains why a run can't proceed.",
    { clientAccountId: CLIENT },
    async ({ clientAccountId }) => {
      try {
        const block = await blocked(clientAccountId);
        if (block) return err(block);
        const c = await buildRunContext(clientAccountId);
        previewCtx.set(clientAccountId, { at: Date.now(), ctx: c });
        return ok({
          blocked: c.blocked,
          clientName: c.clientName,
          services: c.services,
          locations: c.geoPoints.map((g) => `${g.city}, ${g.state}`),
          defaultCity: c.defaultCity,
          ...(c.locationsNote ? { locationsNote: c.locationsNote } : {}),
          maxPerRun: c.maxPerRun,
          autoPublish: c.autoPublish,
          candidates: c.candidates,
        });
      } catch (e) {
        return errOf(e);
      }
    }
  );

  server.tool(
    "photo_preview",
    "Photo Optimization: returns one candidate photo as an image to look at, plus duplicateOf (set when it nearly matches a photo already on GBP or already picked). Use size 2048 to look closer at house fronts, vehicles or signs.",
    {
      clientAccountId: CLIENT,
      sourceFileId: z.string().describe("A candidate's sourceFileId from photo_run_context"),
      size: z.union([z.literal(1024), z.literal(2048)]).optional().describe("Preview long edge in px (default 1024)"),
    },
    async ({ clientAccountId, sourceFileId, size = 1024 }) => {
      try {
        const block = await blocked(clientAccountId);
        if (block) return err(block);
        const ctx = await contextForPreview(clientAccountId);
        if (ctx.blocked) return err(ctx.blocked);
        if (!ctx.candidates.some((c) => c.sourceFileId === sourceFileId)) return err("Not a current candidate for this client");
        const img = await fetchPreview(sourceFileId, size, { clientAccountId });
        const hash = await dHash(img);
        const duplicateOf = await findDuplicate(clientAccountId, hash, ctx.gbpLocationName);
        return {
          content: [
            { type: "image" as const, data: img.toString("base64"), mimeType: "image/jpeg" },
            { type: "text" as const, text: JSON.stringify({ dHash: hash, duplicateOf }) },
          ],
        };
      } catch (e) {
        return errOf(e);
      }
    }
  );

  server.tool(
    "photo_submit",
    "Photo Optimization: submit this run's decisions once (every candidate in exactly one list). The app optimizes, geotags, renames and uploads the picks, then publishes them or queues them for approval. Returns the run headline.",
    {
      clientAccountId: CLIENT,
      picked: z.array(
        z.object({
          sourceFileId: z.string(),
          score: SCORE,
          service: z.string().describe("Exactly one of the context's services: the job this photo shows"),
          city: z.string().describe("City from the context's locations: the one in the folder/filename, else defaultCity"),
          altText: z.string(),
          caption: z.string(),
          keywords: z.string(),
        })
      ),
      held: z.array(z.object({ sourceFileId: z.string(), score: SCORE })),
      rejected: z.array(
        z.object({
          sourceFileId: z.string(),
          reason: z.enum(["IDENTIFYING", "NOT_WORK", "LOW_QUALITY", "DUPLICATE"]),
          note: z.string().max(160).optional().describe('One short line on what you saw, e.g. "house number 28 above the garage"'),
        })
      ),
    },
    async (args) => {
      try {
        const block = await blocked(args.clientAccountId);
        if (block) return err(block);
        return ok(await submitPhotoBatch(args));
      } catch (e) {
        return errOf(e);
      }
    }
  );
}
