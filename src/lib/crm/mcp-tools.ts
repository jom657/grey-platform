// GHL MCP tools — registered on the MagnetOS MCP server (`/api/mcp`).
//
// These expose HighLevel (GHL) sub-account data to agents. Unlike the
// `prod-ghl-mcp` connector (HighLevel's hosted MCP, locked to one
// Private Integration Token / one sub-account), every tool here takes an
// explicit `locationId` and routes through `crmFetch(locationId, …)`,
// which mints/refreshes a per-location OAuth token. That lets an agent
// target ANY connected client sub-account, not just our agency account.
//
// How an agent gets a locationId:
//   - `ghl_list_locations` — every connected sub-account + its linked
//     MagnetOS project/client
//   - `get_project` — now returns the project's `ghlLocationId`
//
// Read-only surface (v1). Writes (create/update/send/book) are deferred.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { getLocation } from "./locations";
import { getPipelines } from "./pipelines";
import { searchContacts, getContact } from "./contacts";
import { searchOpportunities } from "./opportunities";
import { listConversations, getMessages } from "./conversations";
import { listAppointments } from "./calendars";

// ─── Result helpers (mirror route.ts's ok/err) ──────────────────────────

function ok(data: unknown) {
  return {
    content: [
      { type: "text" as const, text: JSON.stringify(data, null, 2) },
    ],
  };
}
function err(message: string) {
  return {
    content: [{ type: "text" as const, text: `Error: ${message}` }],
    isError: true,
  };
}

/** Turns a thrown error into a readable tool error. The common case — no
 *  connected token for the location — is detected off `crmFetch`'s
 *  `GhlLocation not found for locationId=…` throw and rewritten into an
 *  actionable hint. Everything else surfaces verbatim (crmFetchJson
 *  already inlines HighLevel's error body). */
function toErr(e: unknown, locationId?: string) {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes("GhlLocation not found")) {
    return err(
      `No connected HighLevel account for locationId=${locationId ?? "(unknown)"} — connect it at /admin/integrations/crm`
    );
  }
  return err(msg);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const LOC = "locationId of the target HighLevel sub-account. Obtain it from ghl_list_locations or get_project.";

/**
 * Registers the `ghl_*` read tools on the MCP server. Called once from
 * `buildServer()` in `src/app/api/mcp/route.ts`.
 */
export function registerGhlTools(server: McpServer) {
  // ── ghl_list_locations ───────────────────────────────────────────────
  server.tool(
    "ghl_list_locations",
    "List every connected HighLevel (GHL) sub-account and the project/client in this app each is linked to. Use this to discover a valid locationId before calling other ghl_* tools.",
    {},
    async () => {
      const rows = await prisma.ghlLocation.findMany({
        orderBy: { name: "asc" },
        select: {
          locationId: true,
          name: true,
          userType: true,
          lastSyncAt: true,
          projects: { select: { id: true, name: true } },
          clients: { select: { id: true, name: true } },
        },
      });
      return ok(
        rows.map((r) => ({
          locationId: r.locationId,
          name: r.name,
          userType: r.userType,
          lastSyncAt: r.lastSyncAt,
          projects: r.projects,
          clients: r.clients,
        }))
      );
    }
  );

  // ── ghl_get_location ─────────────────────────────────────────────────
  server.tool(
    "ghl_get_location",
    "Get one HighLevel sub-account's details (name, address, timezone, contact info).",
    { locationId: z.string().describe(LOC) },
    async ({ locationId }) => {
      try {
        return ok(await getLocation(locationId));
      } catch (e) {
        return toErr(e, locationId);
      }
    }
  );

  // ── ghl_search_contacts ──────────────────────────────────────────────
  server.tool(
    "ghl_search_contacts",
    "Search a HighLevel sub-account's contacts by name, email, or phone. Empty query returns the most recently updated contacts.",
    {
      locationId: z.string().describe(LOC),
      query: z.string().optional().describe("Name / email / phone substring"),
      limit: z.number().optional().describe("Max results (default 20, max 100)"),
    },
    async ({ locationId, query, limit }) => {
      try {
        return ok(await searchContacts({ locationId, query, limit }));
      } catch (e) {
        return toErr(e, locationId);
      }
    }
  );

  // ── ghl_get_contact ──────────────────────────────────────────────────
  server.tool(
    "ghl_get_contact",
    "Get one contact's full record (tags, source, custom fields) by contact id.",
    {
      locationId: z.string().describe(LOC),
      contactId: z.string().describe("HighLevel contact id"),
    },
    async ({ locationId, contactId }) => {
      try {
        return ok(await getContact({ locationId, contactId }));
      } catch (e) {
        return toErr(e, locationId);
      }
    }
  );

  // ── ghl_get_pipelines ────────────────────────────────────────────────
  server.tool(
    "ghl_get_pipelines",
    "List every opportunity pipeline (with its ordered stages) configured in a HighLevel sub-account. Use before ghl_search_opportunities to resolve pipeline/stage ids.",
    { locationId: z.string().describe(LOC) },
    async ({ locationId }) => {
      try {
        return ok(await getPipelines(locationId));
      } catch (e) {
        return toErr(e, locationId);
      }
    }
  );

  // ── ghl_search_opportunities ─────────────────────────────────────────
  server.tool(
    "ghl_search_opportunities",
    "Search opportunities (deals) in a HighLevel sub-account, optionally filtered by pipeline, status (open/won/lost/abandoned), or a text query.",
    {
      locationId: z.string().describe(LOC),
      pipelineId: z.string().optional().describe("Filter to one pipeline id"),
      status: z
        .string()
        .optional()
        .describe("Filter by status: open | won | lost | abandoned"),
      query: z.string().optional().describe("Text query on deal name"),
      limit: z.number().optional().describe("Max results (default 25, max 100)"),
    },
    async ({ locationId, pipelineId, status, query, limit }) => {
      try {
        return ok(
          await searchOpportunities({
            locationId,
            pipelineId,
            status,
            query,
            limit,
          })
        );
      } catch (e) {
        return toErr(e, locationId);
      }
    }
  );

  // ── ghl_list_conversations ───────────────────────────────────────────
  server.tool(
    "ghl_list_conversations",
    "List conversations (message threads) in a HighLevel sub-account, newest first. Optional text query on contact name / last message.",
    {
      locationId: z.string().describe(LOC),
      query: z.string().optional().describe("Substring on contact name / message"),
      cursor: z.string().optional().describe("Page cursor from a prior call's nextCursor"),
      limit: z.number().optional().describe("Max results (default 25)"),
    },
    async ({ locationId, query, cursor, limit }) => {
      try {
        return ok(await listConversations({ locationId, query, cursor, limit }));
      } catch (e) {
        return toErr(e, locationId);
      }
    }
  );

  // ── ghl_get_conversation_messages ────────────────────────────────────
  server.tool(
    "ghl_get_conversation_messages",
    "Get the messages in one conversation thread (oldest → newest).",
    {
      locationId: z.string().describe(LOC),
      conversationId: z.string().describe("HighLevel conversation id"),
      limit: z.number().optional().describe("Max messages (default 100)"),
    },
    async ({ locationId, conversationId, limit }) => {
      try {
        return ok(await getMessages({ locationId, conversationId, limit }));
      } catch (e) {
        return toErr(e, locationId);
      }
    }
  );

  // ── ghl_list_calendar_events ─────────────────────────────────────────
  server.tool(
    "ghl_list_calendar_events",
    "List calendar appointments in a HighLevel sub-account within a date window. Omit calendarId to fan out across all calendars. Dates are YYYY-MM-DD; default window is today → +30 days.",
    {
      locationId: z.string().describe(LOC),
      calendarId: z.string().optional().describe("Filter to one calendar id"),
      startDate: z.string().optional().describe("Window start, YYYY-MM-DD (default: today)"),
      endDate: z.string().optional().describe("Window end, YYYY-MM-DD (default: +30 days)"),
    },
    async ({ locationId, calendarId, startDate, endDate }) => {
      try {
        const startMs = startDate
          ? Date.parse(`${startDate}T00:00:00Z`)
          : Date.now();
        const endMs = endDate
          ? Date.parse(`${endDate}T23:59:59Z`)
          : Date.now() + 30 * DAY_MS;
        return ok(
          await listAppointments({
            locationId,
            calendarId,
            startTime: startMs,
            endTime: endMs,
          })
        );
      } catch (e) {
        return toErr(e, locationId);
      }
    }
  );
}
