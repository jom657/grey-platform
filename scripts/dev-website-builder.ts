/**
 * Dev tool: a local stand-in for the website builder (the sidecar's POST /platform/website), so the
 * Websites page can be tried by hand. It plays made-up frames: it never starts Claude, needs no token and,
 * like scripts/dev-agent-runner.ts, does not check the request signature. Never used in production: it
 * refuses to start when NODE_ENV=production, binds to 127.0.0.1 only and refuses any non-loopback caller.
 *
 * Usage: see .claude/rules/websites.md. Then:  npm run website:dev-builder
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { localPostRefusal, readJsonBody, sseFrame } from "../src/lib/agency-agents/dev-runner-frames";
import { parseBuilderRequest, planBuilderRun } from "../src/lib/websites/dev-builder-frames";
import type { WebsiteStage } from "../src/lib/websites/stages";

const PORT = 8791;

/** The stage each build had last. Forgotten on restart, so a build starts again at intake. */
const stages = new Map<string, WebsiteStage>();

async function handle(req: IncomingMessage, res: ServerResponse) {
  const refuse = (status: number, error: string) =>
    res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify({ error }));
  const refused = localPostRefusal(req, "/platform/website");
  if (refused) return refuse(refused, "refused");
  const request = parseBuilderRequest(await readJsonBody(req).catch(() => null));
  if ("error" in request) return refuse(request.status, request.error);

  const plan = planBuilderRun(request, stages.get(request.buildId) ?? null);
  // A Stop on the platform closes the connection: stop playing.
  const gone = new AbortController();
  res.on("close", () => gone.abort());
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  for (const step of plan.steps) {
    if (step.afterMs) await sleep(step.afterMs, undefined, { signal: gone.signal });
    res.write(sseFrame(step.frame));
  }
  if (plan.stage) stages.set(request.buildId, plan.stage);
  res.end();
}

function main(): void {
  if (process.env.NODE_ENV === "production") {
    console.error("[dev-website-builder] refusing to start: NODE_ENV is production. This is a local dev tool.");
    process.exit(1);
  }
  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      if ((e as Error).name !== "AbortError") console.error("[dev-website-builder]", (e as Error).message);
      res.end();
    });
  });
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`[dev-website-builder] listening on http://127.0.0.1:${PORT} (POST /platform/website). Local use only.`);
  });
}

main();
