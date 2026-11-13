import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { provisionProject, ProvisionError } from "@/lib/projects/provision";

type ApiKeyDetails = { id: string; createdBy: { id: string; name: string | null; email: string } };

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}
function err(message: string) {
  return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
}

/**
 * Agency tools for onboarding clients through agents. Every client belongs to
 * one agency; white-label clients must never hear from us, so creating one
 * never invites, emails or messages anyone.
 */
export function registerAgencyTools(server: McpServer, apiKey?: ApiKeyDetails) {
  server.tool(
    "list_agencies",
    "List the agencies clients can belong to: Magnet Marketing (kind HOUSE, id agency_magnet) and our white-label partners (kind WHITE_LABEL). Use it to turn an agency name into the agencyId that create_client_project needs. Never guess an agency: if the user didn't say which one, ask.",
    {},
    async () => {
      const agencies = await prisma.agency.findMany({
        select: { id: true, name: true, kind: true },
        orderBy: [{ kind: "asc" }, { name: "asc" }],
      });
      return ok({ agencies });
    },
  );

  server.tool(
    "create_client_project",
    "Create a client and its project under an agency, or find the existing one for the same contact email + business name (repeat purchase: services are merged in). agencyId is required: without it the call is refused, and nothing defaults to Magnet. Never invites, emails or messages the client (do not call assign_project_client for white-label clients). Contact email is optional for white-label clients and required for Magnet's. Services are { code, package } objects, same as set_project_services. Returns projectId, clientAccountId and the agency it was filed under: check it before doing anything else.",
    {
      agencyId: z.string().describe("Agency id from list_agencies (required)"),
      businessName: z.string().min(1).describe("The client's business name; also the project name"),
      ownerId: z.string().optional().describe("Team user who owns the project. Defaults to the API key's owner."),
      contactEmail: z.string().optional().describe("Client contact email. Stored only; never contacted."),
      contactName: z.string().optional().describe("Client contact name. Stored only."),
      services: z
        .array(z.union([z.string(), z.object({ code: z.string(), package: z.string().optional() })]))
        .optional()
        .describe('Purchased services, e.g. [{"code":"SEO","package":"foundation"}]'),
    },
    async ({ agencyId, businessName, ownerId, contactEmail, contactName, services }) => {
      const owner = ownerId ?? apiKey?.createdBy.id;
      if (!owner) return err("Pass ownerId");
      try {
        const result = await provisionProject({
          name: businessName,
          ownerId: owner,
          agencyId,
          kind: "CLIENT",
          clientEmail: contactEmail,
          contactName,
          services,
        });
        console.info(
          `[MCP] create_client_project ${result.data.projectId} agency=${agencyId} created=${result.data.created} by ${apiKey?.createdBy.name ?? apiKey?.id ?? "?"}`,
        );
        return ok({ ...result.data, clientContacted: false });
      } catch (e) {
        if (e instanceof ProvisionError) return err(e.message);
        console.error("[MCP] create_client_project error:", e);
        return err("Failed to create the client project");
      }
    },
  );
}
