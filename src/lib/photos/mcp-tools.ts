// Photo Optimization MCP tools — the sidecar agent's only interface to a
// client's photos. The agent judges (looks, rejects, scores, writes copy);
// MagnetOS does every file operation and all publishing.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildRunContext } from "@/lib/photos/context";
import { fetchPreview } from "@/lib/photos/drive";
import { dHash } from "@/lib/photos/image";
import { findDuplicate } from "@/lib/photos/compare";
import { submitPhotoBatch } from "@/lib/photos/submit";

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const err = (message: string) => ({ content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true });
const errOf = (e: unknown) => err(e instanceof Error ? e.message : String(e));
const CLIENT = z.string().describe("ClientAccount id (the run's clientAccountId)");
const SCORE = z.number().int().min(1).max(10);

/** Registers the `photo_*` tools. Called once from `buildServer()` in `src/app/api/mcp/route.ts`. */
export function registerPhotoTools(server: McpServer) {
  server.tool(
    "photo_run_context",
    "Photo Optimization: the client's services (the jobs they perform), locations + defaultCity, per-run limit, and the NEW Drive photos to judge this run (held photos include their earlier score). 'blocked' explains why a run can't proceed.",
    { clientAccountId: CLIENT },
    async ({ clientAccountId }) => {
      try {
        const c = await buildRunContext(clientAccountId);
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
        const ctx = await buildRunContext(clientAccountId);
        if (ctx.blocked) return err(ctx.blocked);
        if (!ctx.candidates.some((c) => c.sourceFileId === sourceFileId)) return err("Not a current candidate for this client");
        const img = await fetchPreview(sourceFileId, size);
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
    "Photo Optimization: submit this run's decisions once (every candidate in exactly one list). MagnetOS optimizes, geotags, renames and uploads the picks, then publishes them or queues them for approval. Returns the run headline.",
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
        z.object({ sourceFileId: z.string(), reason: z.enum(["IDENTIFYING", "NOT_WORK", "LOW_QUALITY", "DUPLICATE"]) })
      ),
    },
    async (args) => {
      try {
        return ok(await submitPhotoBatch(args));
      } catch (e) {
        return errOf(e);
      }
    }
  );
}
