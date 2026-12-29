// Runs one queued reply of a website build. Follows the AI agent's runChatMessage
// (src/lib/agency-agents/chat-run.ts), without its token, cap and run count: this is only our team's work.
import { condenseFrame, RUN_STOPPED, WAITING_STATUS, type ChatEvent } from "@/lib/agency-agents/chat-events";
import { registerRun, unregisterRun } from "@/lib/agency-agents/run-registry";
import {
  buildTranscript,
  errorText,
  FLUSH_MS,
  MAX_REPLY,
  MAX_TOOL_EVENTS,
  mimeTypeFor,
  pickFiles,
  SHORTENED,
  usageColumns,
} from "@/lib/agency-agents/run-shared";
import { RunRefusedError } from "@/lib/agency-agents/sidecar-run";
import { broadcastRunEvent } from "@/lib/agents/skills/run-broadcaster";
import { createUsageAccumulator, recordAiUsage, WEBSITE_SOURCE } from "@/lib/ai-usage/usage";
import prisma from "@/lib/prisma";
import { teamMember } from "@/lib/websites/access";
import { runWebsiteBuilder, WEBSITE_BUILDER_NOT_AVAILABLE, type BuilderRequest } from "@/lib/websites/builder-run";
import { loadClientFile } from "@/lib/websites/client-file";
import { websiteChannel } from "@/lib/websites/read";

const NOT_CONNECTED = "The website builder isn't connected yet.";
const WRITER_GONE = "The person who sent this message can't use Websites any more.";

class WriterGoneError extends Error {}

/** The fixed text our team sees for a failed run. The raw error goes to the server log only. */
function publicError(err: unknown): string {
  if (err instanceof WriterGoneError) return WRITER_GONE;
  if (err instanceof RunRefusedError && err.message === WEBSITE_BUILDER_NOT_AVAILABLE) return NOT_CONNECTED;
  return errorText(err);
}

/** Tells whoever wrote the message that the reply is there. Never throws: the reply is already saved. */
async function notifyWriter(writerId: string, title: string, build: { id: string; clientName: string }): Promise<void> {
  try {
    // Asked again: someone who became an agency's or a client's user meanwhile must not learn of the build.
    if (!(await teamMember(writerId))) return;
    await prisma.notification.create({
      data: { userId: writerId, type: "CUSTOM", title, message: build.clientName, linkUrl: `/websites/${build.id}` },
    });
  } catch (e) {
    console.error("[websites] notice not saved:", e);
  }
}

export async function runWebsiteMessage(
  messageId: string,
  deps: { run?: typeof runWebsiteBuilder; now?: () => Date } = {},
): Promise<void> {
  const run = deps.run ?? runWebsiteBuilder;
  const now = deps.now ?? (() => new Date());

  const message = await prisma.websiteMessage.findUnique({
    where: { id: messageId },
    include: { build: { include: { clientAccount: { select: { businessName: true } } } } },
  });
  if (!message || message.role !== "ASSISTANT" || message.status !== "QUEUED") return;
  const { build } = message;
  const clientName = build.clientAccount.businessName;
  const send = (event: ChatEvent) => broadcastRunEvent(websiteChannel(build.id), event);

  const startedAt = now();
  // Only while still QUEUED: another worker or a Stop may have got there first.
  const claimed = await prisma.websiteMessage.updateMany({
    where: { id: message.id, status: "QUEUED" },
    data: { status: "RUNNING", startedAt, error: null },
  });
  if (claimed.count === 0) return;

  const controller = registerRun(message.id);
  // Tokens were spent whether or not the reply can still be saved, so they are counted for every end.
  const usage = createUsageAccumulator({ resumed: !!build.sessionId });
  const toolEvents: string[] = [];
  let buffer = "";
  let lastFlush = startedAt.getTime();
  let flushing: Promise<unknown> = Promise.resolve();
  let writerId: string | null = null;
  // What the open chat and the writer are told at the end. Both stay null when the reply was ended elsewhere.
  let ending: ChatEvent | null = null;
  let notice: string | null = null;

  try {
    // A Stop between the claim and registerRun found no run to abort and marked the reply itself.
    const taken = await prisma.websiteMessage.findUnique({ where: { id: message.id }, select: { status: true } });
    if (taken?.status !== "RUNNING") return;
    send({ type: "status", text: "Starting…" });

    const history = await prisma.websiteMessage.findMany({
      where: { buildId: build.id, id: { not: message.id }, createdAt: { lte: message.createdAt } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 40,
      select: { role: true, content: true, createdById: true },
    });
    history.reverse();
    const asked = history.map((m) => m.role).lastIndexOf("USER");
    if (asked < 0) throw new Error("No user message before the queued reply");
    const newText = history[asked].content;
    const earlier = history.slice(0, asked).filter((m) => m.content.trim() !== "");

    // It may have waited for hours: the writer has to be on our team now, not only when they sent it.
    writerId = history[asked].createdById;
    const writer = writerId ? await teamMember(writerId) : null;
    if (!writer) throw new WriterGoneError(WRITER_GONE);

    const request: BuilderRequest = {
      runId: message.id,
      buildId: build.id,
      agencyId: build.agencyId,
      clientAccountId: build.clientAccountId,
      access: "TEAM",
      user: { name: writer.name, role: writer.role },
      client: { slug: build.slug, file: await loadClientFile(build) },
      prompt: `This is a website build for ${clientName}. The message is from ${writer.name}.\n\n${buildTranscript(earlier, newText)}`,
      ...(build.sessionId ? { resume: { sessionId: build.sessionId, prompt: newText } } : {}),
    };
    const result = await run({
      ...request,
      signal: controller.signal,
      onFrame: (frame) => {
        usage.add(frame);
        const event = condenseFrame(frame);
        if (!event) return;
        send(event);
        if (event.type === "status" && event.text !== WAITING_STATUS && toolEvents.length < MAX_TOOL_EVENTS) {
          toolEvents.push(event.text);
        }
        if (event.type === "text") {
          buffer += buffer ? `\n\n${event.text}` : event.text;
          const t = now().getTime();
          if (t - lastFlush >= FLUSH_MS) {
            lastFlush = t;
            const content = buffer;
            flushing = flushing
              .then(() => prisma.websiteMessage.updateMany({ where: { id: message.id, status: "RUNNING" }, data: { content } }))
              .catch((e) => console.error("[websites] partial reply not saved:", e));
          }
        }
      },
    });
    await flushing;
    // A Stop that came in with the answer still counts.
    controller.signal.throwIfAborted();

    const content = result.result.length > MAX_REPLY ? result.result.slice(0, MAX_REPLY) + SHORTENED : result.result;
    const { keep, notSaved } = pickFiles(result, []);
    // DONE only while still RUNNING: a Stop or the stale check may have ended the reply meanwhile. Then
    // nothing else is saved either.
    const saved = await prisma.$transaction(async (tx) => {
      const done = await tx.websiteMessage.updateMany({
        where: { id: message.id, status: "RUNNING" },
        data: {
          status: "DONE",
          content,
          finishedAt: now(),
          error: null,
          // The lines about files stay when there are too many: the reply shows them.
          toolEvents: [...toolEvents.slice(0, Math.max(0, MAX_TOOL_EVENTS - notSaved.length)), ...notSaved].slice(0, MAX_TOOL_EVENTS),
          ...usageColumns(usage.total()),
        },
      });
      if (done.count === 0) return false;
      if (keep.length) {
        await tx.websiteFile.createMany({
          data: keep.map((f) => ({
            buildId: build.id,
            messageId: message.id,
            name: f.name,
            size: f.data.length,
            mimeType: mimeTypeFor(f.name),
            data: new Uint8Array(f.data),
          })),
        });
      }
      // Always written, so the list shows when the reply came. What the builder left out stays as it was.
      await tx.websiteBuild.update({
        where: { id: build.id },
        data: {
          updatedAt: new Date(),
          ...(result.sessionId ? { sessionId: result.sessionId } : {}),
          ...(result.stage ? { stage: result.stage } : {}),
          ...(result.stagingUrl ? { stagingUrl: result.stagingUrl } : {}),
        },
        select: { id: true },
      });
      return true;
    });
    if (saved) {
      ending = { type: "done", messageId: message.id };
      notice = "Website reply ready";
    } else {
      console.error("[websites] reply ended elsewhere before the run finished:", message.id);
    }
  } catch (err) {
    await flushing;
    const stopped = controller.signal.aborted;
    const error = stopped ? RUN_STOPPED : publicError(err);
    console.error(stopped ? "[websites] run stopped:" : "[websites] run failed:", err);
    // Only while still RUNNING: a Stop's own fallback or the stale check may have ended it already (and
    // told the chat), so a second error isn't sent.
    let ended = true;
    try {
      const res = await prisma.websiteMessage.updateMany({
        where: { id: message.id, status: "RUNNING" },
        data: { status: stopped ? "STOPPED" : "FAILED", error, finishedAt: now(), ...usageColumns(usage.total()) },
      });
      ended = res.count > 0;
    } catch (e) {
      console.error("[websites] failed run not saved:", e);
    }
    if (ended) {
      ending = { type: "error", message: error };
      if (!stopped) notice = "Website reply failed";
    }
  } finally {
    unregisterRun(message.id);
  }

  const spent = usage.total();
  if (spent) await recordAiUsage({ source: WEBSITE_SOURCE, agencyId: build.agencyId, clientAccountId: build.clientAccountId }, spent);
  if (ending) send(ending);
  if (notice && writerId) await notifyWriter(writerId, notice, { id: build.id, clientName });
}
