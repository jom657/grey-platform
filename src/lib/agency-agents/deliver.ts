// What staff do with an agency agent's work (Plan 5, Task 6): save a deliverable to the client's
// Drive, send a blog post or page to WordPress as a draft, and accept or dismiss a proposal.
// Every row is reached through tenantDb(agencyId), so another agency's id is "Not found.". Errors
// are fixed public messages; raw Drive, WordPress and database errors stay in the server log.
//
// Whose Drive (grey-label rule 1): ensureFolder / uploadReplace (src/lib/blog/video/drive.ts) run
// on getClientDrive, which resolves the client's agency's own Drive login, then the grey account,
// then refuses (resolveAgencyGoogle). Under OUTBOUND_MODE off/test the writes pass only with the
// `agent-deliverable` reason and AGENTS=on (outbound.ts). WordPress has no such carve-out.
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { agencyUserName } from "@/lib/auth";
import { OutboundBlockedError, type OutboundOpts } from "@/lib/platform/outbound";
import { GOOGLE_DOC, clientDriveRoot, ensureFolder, uploadReplace } from "@/lib/blog/video/drive";
import { NO_DRIVE_FOLDER_MESSAGE, plainDriveError } from "@/lib/blog/drive-delivery";
import { getBlogWpCreds } from "@/lib/blog/config";
import { sanitizeBlogHtml } from "@/lib/blog/validate";
import { renderMarkdownToHtml } from "@/lib/markdown";
import { wpCreateDraft, type WpCreds } from "@/lib/wordpress/client";
import { BRAIN_LISTS, BRAIN_SECTIONS, clientBrainSchema, migrateAiContextToBrain, renderBrainToMarkdown, stampBrainChanges, type ClientBrain } from "@/lib/clients/brain";
import { BrainApiError, applyBrainEdits } from "@/lib/clients/brain-api";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { AgencyTaskInputError, createAgencyTask, updateAgencyTask } from "@/lib/agency-tasks/tasks";
import { AgencyTaskNotFound } from "@/lib/agency-tasks/board";
import { AGENT_LABELS, type AgentKey } from "@/lib/agency-agents/brain-profile";

export type DeliverResult = { ok: true; url: string } | { ok: false; error: string };
export type DecideResult = { ok: true } | { ok: false; error: string };

const NOT_FOUND = "Not found.";
const DRIVE_OFF = "Saving to Drive is off right now.";
const WP_OFF = "Sending to WordPress is off right now.";
const WP_NO_LOGIN = "Add the WordPress login in Blog settings.";
const WP_KIND = "Only blog posts and pages can go to WordPress.";
const WP_FAILED = "Sending to WordPress failed. Check the WordPress login in Blog settings and try again.";
const ALREADY_DECIDED = "Already decided.";
const TASKS_OFF = "Tasks are off for this agency.";
const CANT_APPLY = "That suggestion couldn't be applied. Try again.";
const BAD_SUGGESTION = "This suggestion can't be applied.";
const BRAIN_CORRUPT = "This Brain needs a team fix before it can be edited.";

const AGENT_DELIVERABLE: OutboundOpts = { reason: "agent-deliverable" };
const AGENTS_FOLDER = "AI agents";
const TITLE_IN_FOLDER = 80;

const rawMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "<YYYY-MM-DD> <title>" (UTC date), the title cut to 80 characters, `/` and `\` replaced. */
export function deliverableFolderName(title: string, when: Date): string {
  const ymd = when.toISOString().slice(0, 10);
  return `${ymd} ${title.replace(/[\\/]/g, "-").trim().slice(0, TITLE_IN_FOLDER).trim()}`;
}

function agentLabel(agentKey: string): string {
  return AGENT_LABELS[agentKey as AgentKey] ?? "Agent";
}

function fileNames(files: unknown): string[] {
  return Array.isArray(files) ? files.filter((f): f is string => typeof f === "string" && f.length > 0) : [];
}

/**
 * Saves the deliverable to <client Drive root>/AI agents/<Agent>/<YYYY-MM-DD title>/: the body as a
 * Google Doc named after the title, plus every file the run stored for it (as-is). Saving again
 * reuses the same folder and replaces same-named files, so links keep working.
 */
export async function saveDeliverableToDrive(agencyId: string, deliverableId: string): Promise<DeliverResult> {
  const db = tenantDb(agencyId);
  const row = await db.agentDeliverable.findFirst({
    where: { id: deliverableId },
    select: { id: true, clientAccountId: true, chatId: true, agentKey: true, title: true, body: true, files: true, messageId: true, createdAt: true },
  });
  if (!row) return { ok: false, error: NOT_FOUND };

  try {
    const root = await clientDriveRoot(row.clientAccountId);
    if (!root) return { ok: false, error: NO_DRIVE_FOLDER_MESSAGE };
    const owner = { clientAccountId: row.clientAccountId };

    // The deliverable's files: the ones it names that its run stored (same reply, same chat).
    const names = fileNames(row.files);
    const stored =
      row.messageId && names.length
        ? await db.agentFile.findMany({
            where: { chatId: row.chatId, messageId: row.messageId, name: { in: names } },
            select: { name: true, mimeType: true, data: true },
            orderBy: { createdAt: "asc" },
          })
        : [];

    const agents = await ensureFolder(root, AGENTS_FOLDER, owner, false, AGENT_DELIVERABLE);
    const agentFolder = await ensureFolder(agents, agentLabel(row.agentKey), owner, false, AGENT_DELIVERABLE);
    const folder = await ensureFolder(agentFolder, deliverableFolderName(row.title, row.createdAt), owner, false, AGENT_DELIVERABLE);

    const doc = await uploadReplace(folder, row.title, "text/html", Buffer.from(renderMarkdownToHtml(row.body), "utf8"), owner, {
      convertTo: GOOGLE_DOC,
      ...AGENT_DELIVERABLE,
    });
    for (const f of stored) {
      await uploadReplace(folder, f.name, f.mimeType, Buffer.from(f.data), owner, AGENT_DELIVERABLE);
    }

    await db.agentDeliverable.updateMany({ where: { id: row.id }, data: { driveFileId: doc.id } });
    return { ok: true, url: doc.url };
  } catch (e) {
    if (e instanceof OutboundBlockedError) return { ok: false, error: DRIVE_OFF };
    console.error("[agent-deliver] Drive save failed:", rawMsg(e));
    return { ok: false, error: plainDriveError(e) };
  }
}

/**
 * Sends a BLOG_POST or PAGE deliverable to the client's WordPress as a draft (never published),
 * with the Blog settings login. Sending again returns the draft already made instead of a second one.
 */
export async function sendDeliverableToWordPress(agencyId: string, deliverableId: string): Promise<DeliverResult> {
  const row = await tenantDb(agencyId).agentDeliverable.findFirst({
    where: { id: deliverableId },
    select: { id: true, clientAccountId: true, kind: true, title: true, body: true, wordpressPostId: true },
  });
  if (!row) return { ok: false, error: NOT_FOUND };
  if (row.kind !== "BLOG_POST" && row.kind !== "PAGE") return { ok: false, error: WP_KIND };

  let creds: WpCreds | null = null;
  try {
    // The tenant check above owns the client; the login is an encrypted column tenantDb never returns.
    const config = await prisma.blogAutomationConfig.findUnique({
      where: { clientAccountId: row.clientAccountId },
      select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
    });
    creds = config ? getBlogWpCreds(config) : null;
  } catch (e) {
    console.error("[agent-deliver] WordPress login unreadable:", rawMsg(e));
  }
  if (!creds) return { ok: false, error: WP_NO_LOGIN };
  const siteUrl = creds.siteUrl;

  const editUrl = (id: string) => `${siteUrl.replace(/\/+$/, "")}/wp-admin/post.php?post=${encodeURIComponent(id)}&action=edit`;
  if (row.wordpressPostId) return { ok: true, url: editUrl(row.wordpressPostId) };

  try {
    const draft = await wpCreateDraft(creds, {
      type: row.kind === "PAGE" ? "page" : "post",
      title: row.title,
      html: sanitizeBlogHtml(renderMarkdownToHtml(row.body)),
    });
    // Never store "undefined": no numeric id means the draft can't be found again.
    if (!Number.isInteger(draft.id)) throw new Error("WordPress returned no post id");
    await tenantDb(agencyId).agentDeliverable.updateMany({ where: { id: row.id }, data: { wordpressPostId: String(draft.id) } });
    return { ok: true, url: draft.editUrl };
  } catch (e) {
    if (e instanceof OutboundBlockedError) return { ok: false, error: WP_OFF };
    console.error("[agent-deliver] WordPress draft failed:", rawMsg(e));
    return { ok: false, error: WP_FAILED };
  }
}

const BRAIN_KEYS = new Set<string>([...BRAIN_SECTIONS.map((s) => s.key), ...BRAIN_LISTS.map((l) => l.key)]);

function brainPayload(payload: unknown): { section: string; mode: "append" | "replace"; text: string } | null {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const { section, mode, text } = p;
  if (typeof section !== "string" || !BRAIN_KEYS.has(section)) return null;
  if (mode !== "append" && mode !== "replace") return null;
  if (typeof text !== "string" || !text.trim()) return null;
  return { section, mode, text };
}

function taskPayload(payload: unknown): { title: string; description?: string; dueDate?: string } | null {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  if (typeof p.title !== "string" || !p.title.trim()) return null;
  return {
    title: p.title,
    ...(typeof p.description === "string" && p.description.trim() ? { description: p.description } : {}),
    ...(typeof p.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.dueDate) ? { dueDate: p.dueDate } : {}),
  };
}

/** Applies a Brain suggestion the way the portal Brain editor saves (validated, stamped, markdown mirror). */
async function applyBrainUpdate(agencyId: string, clientAccountId: string, payload: unknown, userId: string): Promise<string | null> {
  const edit = brainPayload(payload);
  if (!edit) return BAD_SUGGESTION;
  const db = tenantDb(agencyId);
  const row = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true, brain: true, aiContext: true } });
  if (!row) return NOT_FOUND;

  let prev: ClientBrain;
  if (row.brain !== null && row.brain !== undefined) {
    // A stored Brain that fails the schema would lose what it holds if saved over (as in the editor).
    const stored = clientBrainSchema.safeParse(row.brain);
    if (!stored.success) return BRAIN_CORRUPT;
    prev = stored.data;
  } else {
    prev = migrateAiContextToBrain(row.aiContext ?? null);
  }

  let next: ClientBrain;
  try {
    // Text sections get the text appended (or replaced); lists get one entry per line.
    next = applyBrainEdits(prev, [{ section: edit.section, mode: edit.mode, content: edit.text }]);
  } catch (e) {
    if (e instanceof BrainApiError) return e.message;
    throw e;
  }
  const parsed = clientBrainSchema.safeParse(next);
  if (!parsed.success) return BAD_SUGGESTION;
  const by = (await agencyUserName(userId).catch(() => null)) || "Agency staff";
  const stamped = stampBrainChanges(prev, parsed.data, by, new Date().toISOString(), "agent");
  await db.clientAccount.updateMany({
    where: { id: clientAccountId },
    data: { brain: stamped as unknown as Prisma.InputJsonValue, aiContext: renderBrainToMarkdown(stamped) },
  });
  try {
    revalidatePath(`/portal/clients/${clientAccountId}`);
  } catch {
    // Outside a request scope.
  }
  return null;
}

/** Creates the suggested task in the client's project (first sub-project, first column), as the portal does. */
async function applyTask(agencyId: string, clientAccountId: string, payload: unknown, userId: string): Promise<string | null> {
  const task = taskPayload(payload);
  if (!task) return BAD_SUGGESTION;
  try {
    const created = await createAgencyTask(agencyId, clientAccountId, "virtual:0", { title: task.title }, userId);
    if (task.description || task.dueDate) {
      await updateAgencyTask(
        agencyId,
        created.id,
        {
          ...(task.description ? { description: task.description } : {}),
          ...(task.dueDate ? { dueDate: new Date(`${task.dueDate}T00:00:00Z`) } : {}),
        },
        userId,
      );
    }
  } catch (e) {
    if (e instanceof AgencyTaskInputError) return e.message;
    if (e instanceof AgencyTaskNotFound) return NOT_FOUND;
    throw e;
  }
  try {
    revalidatePath(`/portal/clients/${clientAccountId}`);
    revalidatePath("/portal/tasks");
  } catch {
    // Outside a request scope.
  }
  return null;
}

/**
 * Accepts a PENDING proposal: claims it (PENDING → ACCEPTED, with who and when) so only one accept
 * applies it, then applies it. If applying fails, the claim is undone and the proposal stays pending.
 */
export async function acceptProposal(agencyId: string, proposalId: string, userId: string): Promise<DecideResult> {
  const db = tenantDb(agencyId);
  const p = await db.agentProposal.findFirst({
    where: { id: proposalId },
    select: { id: true, kind: true, payload: true, status: true, clientAccountId: true },
  });
  if (!p) return { ok: false, error: NOT_FOUND };
  if (p.status !== "PENDING") return { ok: false, error: ALREADY_DECIDED };
  if (p.kind === "TASK" && !(await agencyHasTasks(agencyId))) return { ok: false, error: TASKS_OFF };

  const decidedAt = new Date();
  const claimed = await db.agentProposal.updateMany({
    where: { id: p.id, status: "PENDING" },
    data: { status: "ACCEPTED", decidedById: userId, decidedAt },
  });
  if (claimed.count === 0) return { ok: false, error: ALREADY_DECIDED };

  let error: string | null;
  try {
    error =
      p.kind === "TASK"
        ? await applyTask(agencyId, p.clientAccountId, p.payload, userId)
        : await applyBrainUpdate(agencyId, p.clientAccountId, p.payload, userId);
  } catch (e) {
    console.error("[agent-deliver] applying a proposal failed:", rawMsg(e));
    error = CANT_APPLY;
  }
  if (error) {
    await db.agentProposal.updateMany({
      where: { id: p.id, status: "ACCEPTED", decidedById: userId, decidedAt },
      data: { status: "PENDING", decidedById: null, decidedAt: null },
    });
    return { ok: false, error };
  }
  return { ok: true };
}

/** Dismisses a PENDING proposal (with who and when). Nothing else changes. */
export async function dismissProposal(agencyId: string, proposalId: string, userId: string): Promise<DecideResult> {
  const db = tenantDb(agencyId);
  const p = await db.agentProposal.findFirst({ where: { id: proposalId }, select: { id: true, status: true } });
  if (!p) return { ok: false, error: NOT_FOUND };
  const res = await db.agentProposal.updateMany({
    where: { id: p.id, status: "PENDING" },
    data: { status: "DISMISSED", decidedById: userId, decidedAt: new Date() },
  });
  return res.count === 0 ? { ok: false, error: ALREADY_DECIDED } : { ok: true };
}
