/**
 * Dev tool (team only): run one agency agent on the sidecar (POST /platform/agent) and
 * print the frames as they arrive. Nothing in the product calls the runner yet (Plan 5).
 *
 * Usage:
 *   npm run agent:try -- --agency <Agency id> [--client <ClientAccount id>] --agent <seo|content|ads> --prompt "<text>" [--chat <id>] [--resume <sessionId>]
 *
 * Needs CLAUDE_SIDECAR_URL/TOKEN, AGENT_MCP_URL (a URL the sidecar can reach) and AUTH_SECRET.
 * Prints one short line per frame, never the run token or the database URL. Files the run
 * produced are written to ./agent-try-out/. Refuses unless DATABASE_URL is a platform_* database.
 * Exit: 0 done, 1 failure.
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";

type Args = { agency?: string; client?: string; agent?: string; prompt?: string; chat?: string; resume?: string; help: boolean };

function parseArgs(argv: string[]): Args {
  const out: Args = { help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--agency") out.agency = argv[++i];
    else if (a === "--client") out.client = argv[++i];
    else if (a === "--agent") out.agent = argv[++i];
    else if (a === "--prompt") out.prompt = argv[++i];
    else if (a === "--chat") out.chat = argv[++i];
    else if (a === "--resume") out.resume = argv[++i];
  }
  return out;
}

const USAGE =
  'Usage: npm run agent:try -- --agency <Agency id> [--client <ClientAccount id>] --agent <seo|content|ads> --prompt "<text>" [--chat <id>] [--resume <sessionId>]';

const KNOWN_ERRORS = new Set([
  "Agent MCP URL not configured",
  "Sidecar call timed out",
  "Sidecar stream ended without a result",
  "This chat is already running",
  "The agent runner isn't configured",
  "Claude Code sidecar not configured (set CLAUDE_SIDECAR_URL and CLAUDE_SIDECAR_TOKEN)",
]);

function knownError(e: unknown): string {
  if (!(e instanceof Error)) return "failed";
  // sidecarRefusal texts (429 / 401 / 403 / other statuses) carry a variable tail.
  const known = KNOWN_ERRORS.has(e.message) || e.message.startsWith("The Claude Code sidecar ") || e.message.startsWith("Sidecar responded ");
  return known ? e.message : "failed";
}

function short(s: string): string {
  return s.replace(/\s+/g, " ").trim().slice(0, 120);
}

/** One short text summary for a frame: assistant text, the tool name, or the error message. */
function summarize(frame: object): string {
  const f = frame as {
    type?: string;
    message?: unknown;
    ahead?: unknown;
  };
  if (f.type === "error" && typeof f.message === "string") return short(f.message);
  if (f.type === "queued" && typeof f.ahead === "number") return `ahead ${f.ahead}`;
  if (f.type === "assistant") {
    const content = (frame as { message?: { content?: unknown } }).message?.content;
    if (Array.isArray(content)) {
      for (const part of content as { type?: string; text?: unknown; name?: unknown }[]) {
        if (part.type === "text" && typeof part.text === "string") return short(part.text);
        if (part.type === "tool_use" && typeof part.name === "string") return `tool_use ${short(part.name)}`;
      }
    }
  }
  return "";
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  assertPlatformDatabase(process.env.DATABASE_URL);

  const { AGENT_KEYS } = await import("../src/lib/agency-agents/brain-profile");
  const { signAgentRunToken } = await import("../src/lib/agency-agents/run-token");
  const { runAgencyAgent, agentChannelFor } = await import("../src/lib/agency-agents/sidecar-run");

  if (!args.agency || !args.prompt) {
    console.error(`--agency and --prompt are required.\n${USAGE}`);
    return 1;
  }
  const agentKey = (["seo", "content", "ads"] as const).find((k) => k === args.agent);
  if (!agentKey || !(AGENT_KEYS as readonly string[]).includes(agentKey)) {
    console.error(`--agent must be one of: seo, content, ads.\n${USAGE}`);
    return 1;
  }

  const { default: prisma } = await import("../src/lib/prisma");
  try {
    const agency = await prisma.agency.findUnique({ where: { id: args.agency }, select: { id: true, kind: true, name: true } });
    if (!agency) {
      console.error(`No agency with id ${args.agency}`);
      return 1;
    }
    const chatId = args.chat || `try-${randomUUID().slice(0, 8)}`;
    const runToken = signAgentRunToken({
      agencyId: agency.id,
      clientAccountId: args.client ?? null,
      chatId,
      agentKey,
    });
    if (!runToken) {
      console.error("AUTH_SECRET is not set; run tokens are signed with it.");
      return 1;
    }
    const channel = agentChannelFor(agency);
    console.log(`Agency: ${agency.name} (${agency.id})   Agent: ${agentKey}   Channel: ${channel}   Chat: ${chatId}`);

    const r = await runAgencyAgent({
      runId: randomUUID(),
      agencyId: agency.id,
      chatId,
      agentKey,
      channel,
      prompt: args.prompt,
      ...(args.resume ? { resume: { sessionId: args.resume, prompt: args.prompt } } : {}),
      runToken,
      onFrame: (frame) => {
        const type = (frame as { type?: string }).type ?? "?";
        const text = summarize(frame);
        console.log(text ? `${type}: ${text}` : type);
      },
    });

    console.log(`\nResult: ${short(r.result)}`);
    console.log(`sessionId: ${r.sessionId ?? "(none)"}`);
    if (r.files.length) {
      const dir = path.resolve("agent-try-out");
      mkdirSync(dir, { recursive: true });
      for (const f of r.files) {
        console.log(`file: ${f.name} (${f.size} bytes)`);
        // Names come from the sidecar; keep only the base name so nothing escapes the folder.
        writeFileSync(path.join(dir, path.basename(f.name)), Buffer.from(f.base64, "base64"));
      }
      console.log(`Files written to ${dir}`);
    } else {
      console.log("files: (none)");
    }
    console.log(`skipped: ${r.skipped.length ? r.skipped.map((s) => `${s.name} (${short(s.reason)})`).join(", ") : "(none)"}`);
    return 0;
  } catch (e) {
    console.error(knownError(e));
    return 1;
  } finally {
    await prisma.$disconnect();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error(knownError(e));
    process.exit(1);
  });
