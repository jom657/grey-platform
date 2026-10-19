// The one-off `claude -p` prompt that drafts a reply to a client email, and the
// parser for its JSON answer. MagnetOS gathers every fact; the agent only writes.
import type { ThreadMessage } from "@/lib/email-replies/gmail";

export type DraftContext = {
  clientName: string;
  clientContext: string;
  contactName: string | null;
  /** The Gmail thread, oldest first; null without Gmail read access. */
  thread: ThreadMessage[] | null;
  /** Used when `thread` is null: the task description + follow-up comments. */
  fallbackEmail: string;
  openTasks: { title: string; column: string }[];
  doneTasks: { title: string; doneAt: Date }[];
  sentReplies: { sentAt: Date; body: string }[];
  note: string | null;
  signOff: string;
};

const THREAD_CHARS = 12_000;
const CLIENT_CHARS = 6_000;
const OPEN_TASKS = 30;
const DONE_TASKS = 20;

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Newest messages win; the kept ones are shown oldest first. */
function threadText(thread: ThreadMessage[]): string {
  const kept: string[] = [];
  let used = 0;
  for (const m of [...thread].reverse()) {
    const block = `From: ${m.from}\nDate: ${m.date.toISOString()}\n\n${m.text}`;
    if (kept.length && used + block.length > THREAD_CHARS) break;
    kept.push(block);
    used += block.length;
  }
  return kept.reverse().join("\n\n-----\n\n");
}

export function buildDraftPrompt(ctx: DraftContext): string {
  const email = ctx.thread?.length ? threadText(ctx.thread) : ctx.fallbackEmail.slice(0, THREAD_CHARS);
  const open = ctx.openTasks.slice(0, OPEN_TASKS).map((t) => `- ${t.title} (${t.column})`);
  const done = ctx.doneTasks.slice(0, DONE_TASKS).map((t) => `- ${t.title} (done ${day(t.doneAt)})`);
  const sent = ctx.sentReplies.map((r) => `--- sent ${day(r.sentAt)} ---\n${r.body}`);
  return [
    `You draft a reply email from our marketing agency to our client "${ctx.clientName}".`,
    "You are headless: nobody can answer questions. Do not ask anything, do not edit files, do not call any tools.",
    "A person on our team reviews and edits your draft before anything is sent.",
    "",
    "Rules:",
    "- Answer what the client asked, plainly and warmly. Most replies are 3 to 8 sentences.",
    "- If the request needs work, acknowledge it and say the team is on it.",
    "- Never invent dates, prices or results. Use facts only from the tasks and emails below.",
    "- US English. No em dashes or en dashes. No buzzwords. No internal notes, task ids or links to our tools.",
    `- Address ${ctx.contactName ? ctx.contactName.split(" ")[0] : "the sender"} by first name.`,
    `- End with exactly this sign-off:\n${ctx.signOff}`,
    '- List in "flags" anything the reviewer must check: a promised date, a price, a claim not backed by a task, a question you could not answer, an angry or sensitive tone.',
    ...(ctx.note ? ["", `The team's instruction for this draft (follow it): ${ctx.note}`] : []),
    "",
    'Return ONLY this JSON, nothing else: {"subject": "...", "body": "...", "flags": ["..."]}',
    "",
    "=== The email thread (oldest first) ===",
    email || "(no email text available)",
    ...(sent.length ? ["", "=== Our earlier replies in this thread ===", ...sent] : []),
    "",
    "=== Open tasks for this client ===",
    ...(open.length ? open : ["(none)"]),
    "",
    "=== Finished in the last 30 days ===",
    ...(done.length ? done : ["(none)"]),
    "",
    "=== About the client (AI Context) ===",
    ctx.clientContext.slice(0, CLIENT_CHARS) || "(none)",
  ].join("\n");
}

export function parseDraft(out: string): { subject: string; body: string; flags: string[] } | null {
  const text = out.replace(/```[a-z]*/gi, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(text.slice(start, end + 1)) as { subject?: unknown; body?: unknown; flags?: unknown };
    const body = typeof obj.body === "string" ? obj.body.replace(/\s*[–—]\s*/g, ", ").trim() : "";
    if (!body) return null;
    return {
      subject: typeof obj.subject === "string" ? obj.subject.replace(/\s*[\r\n]+\s*/g, " ").trim() : "",
      body,
      flags: Array.isArray(obj.flags) ? obj.flags.filter((f): f is string => typeof f === "string" && !!f.trim()) : [],
    };
  } catch {
    return null;
  }
}
