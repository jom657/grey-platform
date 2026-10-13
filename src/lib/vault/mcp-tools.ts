// Vault MCP tools — store + update client logins per project. WRITE-ONLY by
// design: there is no reveal tool, so the "MagnetOS never returns a password on
// an agent-facing path" guarantee is preserved. Passwords submitted here go to
// the client's Vaultwarden collection; nothing reads them back out.
// See src/lib/vault/section-write.ts for the shared write core (also used by the
// Project Overview Credentials UI).

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { CREDENTIAL_SECTIONS } from "@/lib/vault/redact";
import { listClientLoginRows, putClientLoginRow, VaultSectionError } from "@/lib/vault/section-write";
import { checkVaultWriteRateLimit } from "@/lib/vault/write-rate-limit";

type ApiKeyDetails = { id: string; createdBy: { id: string; name: string | null } };

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const err = (message: string) => ({ content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true });

const SECTION_KEYS = [...CREDENTIAL_SECTIONS] as [string, ...string[]];

/** Registers the `vault_*` tools. Called once from `buildServer()` in src/app/api/mcp/route.ts. */
export function registerVaultTools(server: McpServer, apiKey?: ApiKeyDetails) {
  server.tool(
    "vault_list_client_logins",
    "List a project's client logins — label, url, username and whether a password is set. NEVER returns a password (by design). Use it to find an existing login's rowId before updating it with vault_put_client_login. Find the projectId via search_projects / get_project.",
    { projectId: z.string().describe("Project id — its linked client's vault is used") },
    async ({ projectId }) => {
      try {
        const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
        if (!project) return err("Project not found");
        return ok({ projectId, logins: await listClientLoginRows(projectId) });
      } catch (e) {
        console.error("[MCP] vault_list_client_logins error:", e);
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  server.tool(
    "vault_put_client_login",
    "Store or update ONE client login. No rowId → create a new login (name + password required). With a rowId (from vault_list_client_logins) → update only the fields you pass (omit password to keep the current one). The password is written to the client's Vaultwarden vault — never stored in plaintext and never readable back through the API. The project must be linked to a client. section defaults to 'allLogins'.",
    {
      projectId: z.string().describe("Project id — must be linked to a client"),
      section: z.enum(SECTION_KEYS).optional().describe("Credential section — default 'allLogins'"),
      rowId: z.string().optional().describe("Existing login's rowId (from vault_list_client_logins) to update. Omit to create."),
      name: z.string().optional().describe("Login label / platform, e.g. 'WordPress Admin'. Required when creating."),
      url: z.string().optional().describe("Login URL"),
      username: z.string().optional().describe("Username or email"),
      password: z.string().optional().describe("Required when creating; omit on update to keep the existing password"),
      notes: z.string().optional().describe("Free-text notes"),
    },
    async ({ projectId, section, rowId, name, url, username, password, notes }) => {
      try {
        const project = await prisma.project.findUnique({
          where: { id: projectId },
          select: { id: true, clientAccountId: true },
        });
        if (!project) return err("Project not found");
        if (!project.clientAccountId)
          return err("Link this project to a client first — credentials are stored in the client's vault.");

        const rl = await checkVaultWriteRateLimit(apiKey?.id ?? "anon", project.clientAccountId);
        if (!rl.ok) return err(`Rate limit: too many credential writes (${rl.window}). Retry in ${rl.retryAfterSec}s.`);

        const saved = await putClientLoginRow({
          projectId,
          clientAccountId: project.clientAccountId,
          section: section ?? "allLogins",
          rowId,
          name,
          url,
          username,
          password,
          notes,
          actor: { userId: apiKey?.createdBy.id ?? null, role: "api", source: "mcp" },
        });
        console.info(
          `[MCP] vault_put_client_login ${projectId}/${saved.section} ${rowId ? `update ${rowId}` : "create"} by ${apiKey?.createdBy.name ?? apiKey?.id ?? "?"}`
        );
        return ok({ saved });
      } catch (e) {
        if (e instanceof VaultSectionError) return err(e.message);
        console.error("[MCP] vault_put_client_login error:", e);
        return err("Failed to store login");
      }
    }
  );
}
