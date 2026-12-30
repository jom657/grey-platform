// What scripts/dev-website-builder.ts answers with: made-up frames in the shape the platform reads
// (builder-run.ts, condenseFrame, the usage collector). Never used by the app; kept under src/ so tsc and
// jest cover it. Nothing here starts Claude.
import { crc32, deflateSync } from "node:zlib";
import type { BuilderDone } from "@/lib/websites/builder-run";
import { isWebsiteStage, WEBSITE_STAGES, type WebsiteStage } from "@/lib/websites/stages";

export type StandInRequest = { runId: string; buildId: string; userName: string; clientName: string; message: string };

export type BuilderStep = { afterMs: number; frame: object };
/** The frames to send, each after its wait, and the stage to remember for the build (null: as it was). */
export type BuilderPlan = { steps: BuilderStep[]; stage: WebsiteStage | null };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;

export function parseBuilderRequest(body: unknown): StandInRequest | { status: 400 | 403; error: string } {
  const invalid = { status: 400, error: "invalid body" } as const;
  if (!isObj(body)) return invalid;
  if (body.access !== "TEAM") return { status: 403, error: "our team only" };
  const { runId, buildId, user, client, prompt, resume } = body;
  if (!isText(runId) || !isText(buildId) || !isText(prompt)) return invalid;
  if (!isObj(user) || !isText(user.name) || !isObj(client) || !isText(client.file)) return invalid;
  if (resume !== undefined && !(isObj(resume) && isText(resume.prompt))) return invalid;
  // A resumed run carries the new message alone; a fresh one ends its transcript with it (buildTranscript).
  const last = prompt.lastIndexOf("\n\nUser: ");
  return {
    runId,
    buildId,
    userName: user.name,
    clientName: /^# (.+)$/m.exec(client.file)?.[1].trim() ?? "(no name in the client file)",
    message: isObj(resume) ? (resume.prompt as string) : last < 0 ? prompt : prompt.slice(last + "\n\nUser: ".length),
  };
}

// ---- pictures ------------------------------------------------------------------------------------

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** A plain PNG: a dark header, then bands that darken every 100 pixels, so scrolling shows. */
function png(width: number, height: number, [r, g, b]: [number, number, number]): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  const rows = Buffer.alloc(height * (width * 3 + 1)); // each row starts with filter byte 0
  for (let y = 0; y < height; y++) {
    const shade = y < 40 ? 0.35 : 1 - (Math.floor(y / 100) % 4) * 0.12;
    const row = y * (width * 3 + 1) + 1;
    rows.fill(Buffer.from([r * shade, g * shade, b * shade]), row, row + width * 3);
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

// ---- frames --------------------------------------------------------------------------------------

const file = (name: string, data: Buffer): BuilderDone["files"][number] => ({ name, size: data.length, base64: data.toString("base64") });

const USAGE = { input: 1200, output: 300, cacheRead: 4000, cacheWrite: 500, costUsd: 0.01 };

/** The stage after `before`: intake first, complete for good. */
function stageAfter(before: WebsiteStage | null): WebsiteStage {
  if (before === null) return WEBSITE_STAGES[0];
  return before === "complete" ? before : (WEBSITE_STAGES[WEBSITE_STAGES.indexOf(before) + 1] ?? "complete");
}

export function planBuilderRun(r: StandInRequest, before: WebsiteStage | null): BuilderPlan {
  const steps: BuilderStep[] = [];
  const parts: string[] = [];
  const add = (afterMs: number, frame: object) => steps.push({ afterMs, frame });
  // One assistant message with its usage, as claude -p streams them; the id keeps a stopped run's count right.
  const assistant = (afterMs: number, content: object) =>
    add(afterMs, {
      type: "assistant",
      message: { id: `standin-${r.runId}-${steps.length}`, content: [content], usage: { input_tokens: 100, output_tokens: 25 } },
    });
  const status = (afterMs: number, tool: string) => assistant(afterMs, { type: "tool_use", name: tool, input: {} });
  const say = (afterMs: number, text: string) => {
    parts.push(text);
    assistant(afterMs, { type: "text", text });
  };
  const intro = `Stand-in builder, not the real one. ${r.userName} wrote this message, for ${r.clientName}.`;
  const done = (files: BuilderDone["files"], build?: BuilderDone["build"]) => {
    const result = parts.join("\n\n");
    const sessionId = `standin-${r.buildId}`;
    add(0, {
      type: "result",
      subtype: "success",
      is_error: false,
      result,
      session_id: sessionId,
      num_turns: 3,
      duration_ms: steps.reduce((ms, s) => ms + s.afterMs, 0),
      total_cost_usd: USAGE.costUsd,
      model_usage_since_last_result: {
        "stand-in": {
          inputTokens: USAGE.input,
          outputTokens: USAGE.output,
          cacheReadInputTokens: USAGE.cacheRead,
          cacheCreationInputTokens: USAGE.cacheWrite,
          costUSD: USAGE.costUsd,
        },
      },
    });
    add(0, { type: "done", runId: r.runId, result, sessionId, files, skipped: [], version: "stand-in", ...(build ? { build } : {}) });
  };

  add(0, { type: "started", runId: r.runId });
  let stage: WebsiteStage | null = null;
  switch (r.message.trim().toLowerCase()) {
    case "fail":
      status(0, "Skill");
      add(1000, { type: "error", runId: r.runId, message: "The stand-in builder was asked to fail." });
      break;
    case "pictures":
      status(0, "Skill");
      status(1000, "Write");
      say(1000, `${intro} Here are three pictures and a note.`);
      done([
        file("wide.png", png(1440, 900, [70, 130, 180])),
        file("tall-phone.png", png(390, 2400, [80, 160, 100])),
        file("small.png", png(600, 400, [190, 110, 60])),
        file("notes.txt", Buffer.from(`Made-up notes for ${r.clientName}.\n`)),
      ]);
      break;
    case "long": {
      status(0, "Skill");
      const lines = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of 60: made-up text to fill the chat for ${r.clientName}.`);
      lines[0] = `${intro} Line 1 of 60.`;
      for (let i = 0; i < 10; i++) say(1000, lines.slice(i * 6, i * 6 + 6).join("\n"));
      done([]);
      break;
    }
    case "slow":
      for (let i = 0; i < 12; i++) status(i ? 5000 : 0, i % 2 ? "WebSearch" : "Write");
      say(5000, `${intro} That took a minute.`);
      done([]);
      break;
    case "bad":
      status(0, "Skill");
      say(1000, `${intro} The stage, link and file name sent with this are wrong on purpose.`);
      done([file("../evil.png", png(100, 100, [200, 60, 60]))], { stage: "party", stagingUrl: "javascript:alert(1)" });
      break;
    default: {
      stage = stageAfter(isWebsiteStage(before) ? before : null);
      const hasSite = stage === "complete" || WEBSITE_STAGES.indexOf(stage) >= WEBSITE_STAGES.indexOf("homepage");
      status(0, "Skill");
      status(1000, "Write");
      say(1000, intro);
      say(500, `This step is "${stage}". Send pictures, long, slow, bad or fail to try the other cases.`);
      done([file(`${stage}.png`, png(320, 200, [120, 100, 180]))], { stage, ...(hasSite ? { stagingUrl: "https://example.com/" } : {}) });
    }
  }
  return { steps, stage };
}
