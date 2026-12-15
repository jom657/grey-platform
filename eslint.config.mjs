import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Agency portal code reaches the database only through tenantDb(agencyId)
  // (src/lib/tenant/db.ts), never the unscoped client (spec §6.4).
  {
    files: ["src/app/(portal)/**", "src/lib/portal/**", "src/components/portal/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "@/lib/prisma", message: "Portal code must use tenantDb(agencyId)." },
            { name: "@prisma/client", message: "Portal code must use tenantDb(agencyId)." },
            {
              name: "@/lib/analytics-store/read",
              importNames: ["loadStoreClients", "loadStoreClientNames"],
              message: "Unscoped reader: portal code loads clients with loadPortalStoreClients (tenantDb).",
            },
          ],
          patterns: [{ group: ["**/lib/prisma", "**/generated/prisma/**"], message: "Portal code must use tenantDb(agencyId)." }],
        },
      ],
    },
  },
  // Agency task code: same ban. people.ts (reads User after a tenant ownership check) and
  // feature.ts (reads Agency) are the only exceptions; tests set env and import prisma dynamically.
  {
    files: ["src/lib/agency-tasks/**", "src/actions/portal-tasks.ts", "src/actions/portal-projects.ts"],
    ignores: ["src/lib/agency-tasks/people.ts", "src/lib/agency-tasks/feature.ts", "src/lib/agency-tasks/__tests__/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "@/lib/prisma", message: "Agency task code must use tenantDb(agencyId)." },
            { name: "@prisma/client", importNames: ["PrismaClient"], message: "Agency task code must use tenantDb(agencyId)." },
          ],
          patterns: [{ group: ["**/lib/prisma", "**/generated/prisma/**"], message: "Agency task code must use tenantDb(agencyId)." }],
        },
      ],
    },
  },
  // Agent MCP tools read client data through tenantDb(agencyId) or helpers that take agencyId,
  // never the unscoped client (the portal ban above doesn't cover these globs).
  {
    files: ["src/lib/agency-agents/mcp/*-tools.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "@/lib/prisma", message: "Agent tools must use tenantDb(agencyId) or a helper that takes agencyId." }],
          patterns: [{ group: ["**/lib/prisma", "**/generated/prisma/**"], message: "Agent tools must use tenantDb(agencyId) or a helper that takes agencyId." }],
        },
      ],
    },
  },
  // Team agent MCP tools (/api/team-mcp): same ban. Scope checks (context.ts) and the call log
  // (server.ts) are the only raw uses, and they aren't *-tools.ts files.
  {
    files: ["src/lib/team-mcp/*-tools.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "@/lib/prisma", message: "Team agent tools must use tenantDb(agencyId) or a helper that takes agencyId." }],
          patterns: [{ group: ["**/lib/prisma", "**/generated/prisma/**"], message: "Team agent tools must use tenantDb(agencyId) or a helper that takes agencyId." }],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Local agent worktree copies are not this repo's code.
    ".claude/**",
  ]),
]);

export default eslintConfig;
