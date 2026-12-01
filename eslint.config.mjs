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
          ],
          patterns: [{ group: ["**/lib/prisma", "**/generated/prisma/**"], message: "Portal code must use tenantDb(agencyId)." }],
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
