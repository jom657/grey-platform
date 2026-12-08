/**
 * Dev tool (team only): mint a 30-minute agent run token for local checks of
 * /api/agent-mcp, before the chat (Plan 5) and the sidecar runner (Plan 3) exist.
 *
 * Usage:
 *   npm run agent:token -- --agency <Agency id> [--client <ClientAccount id>] --agent <sonic|seo|content|ads> [--chat <id>]
 *
 * Prints the token and a ready-to-use `--mcp-config` JSON for `claude -p`, pointing
 * at http://localhost:3000/api/agent-mcp. Prints no secret other than the run
 * token itself. Refuses unless DATABASE_URL is a platform_* database.
 * Exit: 0 token printed, 1 bad input or unknown agency/client, 2 AUTH_SECRET unset.
 */
import "dotenv/config";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";

type Args = { agency?: string; client?: string; agent?: string; chat?: string; help: boolean };

function parseArgs(argv: string[]): Args {
  const out: Args = { help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--agency") out.agency = argv[++i];
    else if (a === "--client") out.client = argv[++i];
    else if (a === "--agent") out.agent = argv[++i];
    else if (a === "--chat") out.chat = argv[++i];
  }
  return out;
}

const USAGE =
  "Usage: npm run agent:token -- --agency <Agency id> [--client <ClientAccount id>] --agent <sonic|seo|content|ads> [--chat <id>]";

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  assertPlatformDatabase(process.env.DATABASE_URL);

  const { AGENT_KEYS } = await import("../src/lib/agency-agents/brain-profile");
  const { signAgentRunToken } = await import("../src/lib/agency-agents/run-token");

  if (!process.env.AUTH_SECRET) {
    console.error("AUTH_SECRET is not set; run tokens are signed with it.");
    return 2;
  }
  if (!args.agency) {
    console.error(`--agency is required.\n${USAGE}`);
    return 1;
  }
  const agentKey = (AGENT_KEYS as readonly string[]).find((k) => k === args.agent);
  if (!agentKey) {
    console.error(`--agent must be one of: ${AGENT_KEYS.join(", ")}.\n${USAGE}`);
    return 1;
  }

  const { default: prisma } = await import("../src/lib/prisma");
  const { tenantDb } = await import("../src/lib/tenant/db");
  try {
    const agency = await prisma.agency.findUnique({ where: { id: args.agency }, select: { id: true, name: true } });
    if (!agency) {
      console.error(`No agency with id ${args.agency}`);
      return 1;
    }
    if (args.client) {
      const client = await tenantDb(agency.id).clientAccount.findFirst({
        where: { id: args.client },
        select: { id: true },
      });
      if (!client) {
        console.error(`Client ${args.client} is not a client of agency ${agency.id}`);
        return 1;
      }
    }

    const chatId = args.chat || `dev-${Date.now()}`;
    const token = signAgentRunToken({
      agencyId: agency.id,
      clientAccountId: args.client ?? null,
      chatId,
      agentKey: agentKey as (typeof AGENT_KEYS)[number],
    });
    if (!token) {
      console.error("AUTH_SECRET is not set; run tokens are signed with it.");
      return 2;
    }

    const mcpConfig = {
      mcpServers: {
        "agency-agents": {
          type: "http",
          url: "http://localhost:3000/api/agent-mcp",
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    };
    console.log(`Agency: ${agency.name} (${agency.id})`);
    console.log(`Client: ${args.client ?? "(none, agency-level chat)"}`);
    console.log(`Agent: ${agentKey}   Chat: ${chatId}   Valid for 30 minutes`);
    console.log("\nToken:");
    console.log(token);
    console.log("\n--mcp-config JSON for claude -p:");
    console.log(JSON.stringify(mcpConfig));
    console.log(
      "\nThe agency still needs the features tool:agents and agent:" + agentKey + " (the house agency passes every key).",
    );
    return 0;
  } finally {
    await prisma.$disconnect();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
