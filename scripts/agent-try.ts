/**
 * Dev tool (team only): run the agent on the sidecar (POST /platform/agent) and print the
 * frames as they arrive. --access is the level it runs at (default agency).
 *
 * Usage:
 *   npm run agent:try -- --agency <Agency id> [--client <ClientAccount id>] [--access agency|team] (--prompt "<text>" | --prompt-file <path>) [--chat <id>] [--resume <sessionId>] [--parity <slug> [--discord <path>]]
 *
 * --parity writes ./agent-parity/<date>-<slug>/ (prompt, platform result and files, the work it saved,
 * the Discord output, a review checklist) so the team can compare it with the Discord agent.
 *
 * Needs CLAUDE_SIDECAR_URL/TOKEN, AGENT_MCP_URL (a URL the sidecar can reach) and AUTH_SECRET.
 * Prints one short line per frame, never the run token or the database URL. Files the run
 * produced are written to ./agent-try-out/. Refuses unless DATABASE_URL is a platform_* database.
 * Exit: 0 done, 1 failure.
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { copyFileSync, createWriteStream, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { accessArg } from "../src/lib/agency-agents/dev-runner-frames";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";

type Args = { agency?: string; client?: string; access?: string; prompt?: string; promptFile?: string; parity?: string; discord?: string; chat?: string; resume?: string; help: boolean };

function parseArgs(argv: string[]): Args {
  const out: Args = { help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--agency") out.agency = argv[++i];
    else if (a === "--client") out.client = argv[++i];
    else if (a === "--access") out.access = argv[++i];
    else if (a === "--prompt") out.prompt = argv[++i];
    else if (a === "--prompt-file") out.promptFile = argv[++i];
    else if (a === "--parity") out.parity = argv[++i];
    else if (a === "--discord") out.discord = argv[++i];
    else if (a === "--chat") out.chat = argv[++i];
    else if (a === "--resume") out.resume = argv[++i];
  }
  return out;
}

const USAGE =
  'Usage: npm run agent:try -- --agency <Agency id> [--client <ClientAccount id>] [--access agency|team] (--prompt "<text>" | --prompt-file <path>) [--chat <id>] [--resume <sessionId>] [--parity <slug> [--discord <path>]]';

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

  const { ASSISTANT_KEY } = await import("../src/lib/agency-agents/brain-profile");
  const { signAgentRunToken } = await import("../src/lib/agency-agents/run-token");
  const { runAgencyAgent, agentChannelFor } = await import("../src/lib/agency-agents/sidecar-run");

  if (args.prompt && args.promptFile) {
    console.error(`Use --prompt or --prompt-file, not both.\n${USAGE}`);
    return 1;
  }
  let prompt = args.prompt;
  if (args.promptFile) {
    try {
      prompt = readFileSync(args.promptFile, "utf8");
    } catch {
      console.error("Can't read the --prompt-file.");
      return 1;
    }
  }
  if (!args.agency || !prompt) {
    console.error(`--agency and a prompt (--prompt or --prompt-file) are required.\n${USAGE}`);
    return 1;
  }
  const { paritySlugOk, parityFolderName, parityChecklist } = await import("../src/lib/agency-agents/parity");
  if (args.parity !== undefined && !paritySlugOk(args.parity)) {
    console.error(`--parity must be a short slug (lowercase letters, digits, dashes).\n${USAGE}`);
    return 1;
  }
  if (args.discord && !args.parity) {
    console.error(`--discord needs --parity.\n${USAGE}`);
    return 1;
  }
  const access = accessArg(args.access);
  if (!access) {
    console.error(`--access must be agency or team.\n${USAGE}`);
    return 1;
  }

  const { default: prisma } = await import("../src/lib/prisma");
  try {
    const agency = await prisma.agency.findUnique({ where: { id: args.agency }, select: { id: true, name: true } });
    if (!agency) {
      console.error(`No agency with id ${args.agency}`);
      return 1;
    }
    const chatId = args.chat || `try-${randomUUID().slice(0, 8)}`;
    const runToken = signAgentRunToken({
      agencyId: agency.id,
      clientAccountId: args.client ?? null,
      chatId,
      agentKey: ASSISTANT_KEY,
      access,
    });
    if (!runToken) {
      console.error("AUTH_SECRET is not set; run tokens are signed with it.");
      return 1;
    }
    const channel = agentChannelFor(access);
    console.log(`Agency: ${agency.name} (${agency.id})   Access: ${access}   Channel: ${channel}   Chat: ${chatId}`);

    const runId = randomUUID();
    const r = await runAgencyAgent({
      runId,
      agencyId: agency.id,
      chatId,
      agentKey: ASSISTANT_KEY,
      access,
      channel,
      prompt,
      ...(args.resume ? { resume: { sessionId: args.resume, prompt } } : {}),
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

    if (args.parity) {
      const now = new Date();
      const folder = path.resolve("agent-parity", parityFolderName(now, args.parity));
      const filesDir = path.join(folder, "platform-files");
      mkdirSync(filesDir, { recursive: true });
      writeFileSync(path.join(folder, "prompt.txt"), prompt, "utf8");
      writeFileSync(path.join(folder, "platform.md"), r.result, "utf8");
      for (const f of r.files) writeFileSync(path.join(filesDir, path.basename(f.name)), Buffer.from(f.base64, "base64"));
      const { fetchLargeRunFile } = await import("../src/lib/agency-agents/run-files");
      for (const lf of r.largeFiles) {
        const got = await fetchLargeRunFile(runId, lf.name);
        if (!got) {
          console.log(`large file not available: ${lf.name}`);
          continue;
        }
        await pipeline(Readable.fromWeb(got.body as import("node:stream/web").ReadableStream), createWriteStream(path.join(filesDir, path.basename(lf.name))));
        console.log(`large file: ${lf.name} (${lf.size} bytes)`);
      }
      // The work this run saved, read through the agency's tenant client (chat ids are unique per run).
      const { tenantDb } = await import("../src/lib/tenant/db");
      const db = tenantDb(agency.id);
      const deliverables = await db.agentDeliverable.findMany({
        where: { chatId },
        select: { kind: true, title: true },
        orderBy: { createdAt: "asc" },
      });
      const proposals = await db.agentProposal.findMany({
        where: { chatId },
        select: { kind: true, actionKind: true, payload: true },
        orderBy: { createdAt: "asc" },
      });
      writeFileSync(
        path.join(folder, "platform-work.json"),
        JSON.stringify(
          {
            deliverables: deliverables.map((d) => ({ kind: d.kind, title: d.title })),
            proposals: proposals.map((p) => ({ kind: p.kind, actionKind: p.actionKind, payload: p.payload })),
          },
          null,
          2,
        ),
        "utf8",
      );
      if (args.discord) copyFileSync(args.discord, path.join(folder, "discord.md"));
      else writeFileSync(path.join(folder, "discord.md"), "Paste the Discord agent's output here.\n", "utf8");
      writeFileSync(
        path.join(folder, "checklist.md"),
        parityChecklist({
          job: args.parity,
          agencyName: agency.name,
          clientAccountId: args.client ?? null,
          agentKey: ASSISTANT_KEY,
          channel,
          date: now.toISOString().slice(0, 10),
          prompt,
        }),
        "utf8",
      );
      console.log(`Parity folder: ${folder}`);
    }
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
