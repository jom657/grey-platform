// What staff do with an agency agent's work (Plan 5, Task 6): save a deliverable to the client's
// Drive, send a blog post or page to WordPress as a draft, and accept or dismiss a proposal.
// Every row is reached through tenantDb(agencyId), so another agency's id is "Not found.". Errors
// are fixed public messages; raw Drive, WordPress and database errors stay in the server log.
//
// Whose Drive (grey-label rule 1): ensureFolder / uploadReplace (src/lib/blog/video/drive.ts) run
// on getClientDrive, which resolves the client's agency's own Drive login, then the grey account,
// then refuses (resolveAgencyGoogle). Under OUTBOUND_MODE off/test the writes pass only with the
// `agent-deliverable` reason and AGENTS=on (outbound.ts). WordPress has no such carve-out.
import crypto from "node:crypto";
import { Readable, Transform, pipeline } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { OutboundBlockedError, outboundAllowed, type OutboundOpts } from "@/lib/platform/outbound";
import type { DriveOwner } from "@/lib/platform/client-drive";
import { GOOGLE_DOC, clientDriveRoot, ensureFolder, trashFile, uploadReplace, uploadStream } from "@/lib/blog/video/drive";
import { NO_DRIVE_FOLDER_MESSAGE, plainDriveError } from "@/lib/blog/drive-delivery";
import { getBlogWpCreds } from "@/lib/blog/config";
import { sanitizeBlogHtml } from "@/lib/blog/validate";
import { renderMarkdownToHtml } from "@/lib/markdown";
import { WpNotDraftError, wpCreateDraft, wpEditUrl, wpUpdateDraft, type WpCreds } from "@/lib/wordpress/client";
import { BRAIN_LISTS, BRAIN_SECTIONS, clientBrainSchema, migrateAiContextToBrain, renderBrainToMarkdown, stampBrainChanges, type ClientBrain } from "@/lib/clients/brain";
import { BrainApiError, applyBrainEdits } from "@/lib/clients/brain-api";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { AgencyTaskInputError, createAgencyTask, updateAgencyTask } from "@/lib/agency-tasks/tasks";
import { AgencyTaskNotFound } from "@/lib/agency-tasks/board";
import { AGENT_LABELS, ASSISTANT_KEY, type AgentKey } from "@/lib/agency-agents/brain-profile";
import { fetchLargeRunFile, loadRunFile, mimeTypeFor, storedLargeFiles } from "@/lib/agency-agents/run-files";

export type DeliverResult = { ok: true; url: string } | { ok: false; error: string };
export type DecideResult = { ok: true } | { ok: false; error: string };

const NOT_FOUND = "Not found.";
export const DRIVE_OFF = "Saving to Drive is off right now.";
export const WP_OFF = "Sending to WordPress is off right now.";
export const WP_NO_LOGIN = "Add the WordPress login in Blog settings.";
const WP_NOT_DRAFT = "Only drafts can be changed. This one isn't a draft any more.";
const WP_KIND = "Only blog posts and pages can go to WordPress.";
export const WP_FAILED = "Sending to WordPress failed. Check the WordPress login in Blog settings and try again.";
const ALREADY_DECIDED = "Already decided.";
const USE_APPROVE = "Use Approve on the action card.";
const TASKS_OFF = "Tasks are off for this agency.";
const CANT_APPLY = "That suggestion couldn't be applied. Try again.";
const BAD_SUGGESTION = "This suggestion can't be applied.";
const BRAIN_CORRUPT = "This Brain needs a team fix before it can be edited.";
const FILE_MISSING = "That file wasn't saved from the run.";
const FILE_EXPIRED = "This file has expired. Ask the agent to make it again.";
const FILE_INCOMPLETE = "The file didn't arrive whole. Try again.";
const NEEDS_CLIENT_CHAT = "Save to Drive needs a client chat.";
const FILES_FOLDER = "Files";
/** Decision 3: a large-file transfer (sidecar → Drive) gets 10 minutes. */
const LARGE_FILE_TRANSFER_MS = 10 * 60 * 1000;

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
 * <client Drive root>/AI agents/<folderName>, made where missing (reason agent-deliverable). Work of
 * the old SEO, Content and Ads agents keeps its "AI agents/<label>/<folderName>", so saving it again
 * replaces the same files. Null when the client has no Drive folder.
 */
export async function agentDeliveryFolder(
  clientAccountId: string,
  agentKey: string,
  folderName: string,
): Promise<{ folderId: string; owner: DriveOwner } | null> {
  const root = await clientDriveRoot(clientAccountId);
  if (!root) return null;
  const owner = { clientAccountId };
  const agents = await ensureFolder(root, AGENTS_FOLDER, owner, false, AGENT_DELIVERABLE);
  const parent =
    agentKey === ASSISTANT_KEY ? agents : await ensureFolder(agents, agentLabel(agentKey), owner, false, AGENT_DELIVERABLE);
  return { folderId: await ensureFolder(parent, folderName, owner, false, AGENT_DELIVERABLE), owner };
}

/**
 * Saves the deliverable to <client Drive root>/AI agents/<YYYY-MM-DD title>/: the body as a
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

    const dest = await agentDeliveryFolder(row.clientAccountId, row.agentKey, deliverableFolderName(row.title, row.createdAt));
    if (!dest) return { ok: false, error: NO_DRIVE_FOLDER_MESSAGE };
    const { folderId: folder, owner } = dest;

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

/** `fileId`: the Drive file the save wrote; on a hash mismatch, the one it trashed (a save in place restores it). */
type RunFileSave = DeliverResult & { fileId?: string };

/**
 * Saves one file of a run to <client Drive root>/AI agents/<folderName>/. A stored file goes
 * up with uploadReplace. A large file is streamed from the sidecar straight into Drive (never into
 * memory or the database), hashed on the way, within 10 minutes; a hash that doesn't match the
 * sidecar's and the stored one trashes the upload. An expired file is refused before any fetch, and
 * a file the sidecar no longer has before any upload. `fileId` replaces that Drive file in place.
 * The caller has already proven the chat and client are this agency's.
 */
export async function saveRunFileToDrive(
  agencyId: string,
  input: { clientAccountId: string; chatId: string; messageId: string; agentKey: string; name: string; folderName: string; fileId?: string },
): Promise<RunFileSave> {
  const db = tenantDb(agencyId);
  const file = await loadRunFile(db, { chatId: input.chatId, messageId: input.messageId }, input.name);
  if (!file) return { ok: false, error: FILE_MISSING };
  const inPlace = input.fileId ? { fileId: input.fileId } : {};

  if (file.kind === "stored") {
    try {
      const dest = await agentDeliveryFolder(input.clientAccountId, input.agentKey, input.folderName);
      if (!dest) return { ok: false, error: NO_DRIVE_FOLDER_MESSAGE };
      const up = await uploadReplace(dest.folderId, file.name, file.mimeType, file.data, dest.owner, { ...AGENT_DELIVERABLE, ...inPlace });
      return { ok: true, url: up.url, fileId: up.id };
    } catch (e) {
      if (e instanceof OutboundBlockedError) return { ok: false, error: DRIVE_OFF };
      console.error("[agent-deliver] Drive save failed:", rawMsg(e));
      return { ok: false, error: plainDriveError(e) };
    }
  }

  if (file.expiresAt.getTime() <= Date.now()) return { ok: false, error: FILE_EXPIRED };
  // One abort for the whole transfer: the 10-minute timer, a broken sidecar stream or a hash
  // mismatch ends both the sidecar fetch and the Drive request. googleapis pipes media.body with
  // .pipe(), which never passes a source error on, so the Drive call needs the signal itself.
  const transfer = new AbortController();
  const signal = transfer.signal;
  const timer = setTimeout(() => transfer.abort(new Error("Large file transfer took over 10 minutes")), LARGE_FILE_TRANSFER_MS);
  let body: ReadableStream<Uint8Array> | null = null;
  let dest: { folderId: string; owner: DriveOwner } | null = null;
  let up: { id: string; url: string } | null = null;
  try {
    // Checked before the fetch, so a refused save never opens the sidecar stream or makes folders.
    const root = await clientDriveRoot(input.clientAccountId);
    if (!root) return { ok: false, error: NO_DRIVE_FOLDER_MESSAGE };
    if (!outboundAllowed("drive", root, AGENT_DELIVERABLE)) return { ok: false, error: DRIVE_OFF };

    let fetched;
    try {
      fetched = await fetchLargeRunFile(input.messageId, file.name, { signal });
    } catch (e) {
      console.error("[agent-deliver] large file fetch failed:", rawMsg(e));
      return { ok: false, error: FILE_INCOMPLETE };
    }
    if (!fetched) return { ok: false, error: FILE_EXPIRED };
    body = fetched.body;
    if (fetched.sha256 !== file.sha256) {
      console.error("[agent-deliver] the sidecar's hash differs from the stored one:", file.name);
      return { ok: false, error: FILE_INCOMPLETE };
    }

    dest = await agentDeliveryFolder(input.clientAccountId, input.agentKey, input.folderName);
    if (!dest) return { ok: false, error: NO_DRIVE_FOLDER_MESSAGE };
    if (signal.aborted) throw signal.reason; // the 10 minutes ran out while folders were made

    // Hash while streaming: every chunk passes through on its way to Drive. The last check runs
    // before the stream ends, so a file that doesn't match never completes its upload.
    const hash = crypto.createHash("sha256");
    const hasher = new Transform({
      transform(chunk: Buffer, _enc, done) {
        hash.update(chunk);
        done(null, chunk);
      },
      flush(done) {
        done(hash.digest("hex") === file.sha256 ? null : new Error("Large file hash mismatch"));
      },
    });
    const source = Readable.fromWeb(body as unknown as NodeWebReadableStream<Uint8Array>);
    body = null; // the pipeline owns it now
    signal.addEventListener("abort", () => source.destroy(), { once: true });
    const piped = pipeline(source, hasher, (err) => {
      if (err) transfer.abort(err);
    });
    up = await uploadStream(dest.folderId, file.name, mimeTypeFor(file.name), piped, dest.owner, {
      ...AGENT_DELIVERABLE,
      ...inPlace,
      signal,
    });
    if (signal.aborted) throw signal.reason;
    return { ok: true, url: up.url, fileId: up.id };
  } catch (e) {
    // Any failure ends the transfer: a Drive refusal (403 and the like) after the pipeline took the body
    // would otherwise leave the sidecar stream open. The abort listener destroys the source.
    const aborted = signal.aborted;
    if (!aborted) transfer.abort(e);
    if (e instanceof OutboundBlockedError) return { ok: false, error: DRIVE_OFF };
    console.error("[agent-deliver] large file save failed:", rawMsg(e));
    if (!aborted) return { ok: false, error: plainDriveError(e) };
    // The bytes didn't all arrive (timeout, broken stream, hash mismatch). A Drive file made anyway is trashed.
    if (up && dest) {
      await trashFile(up.id, dest.owner, AGENT_DELIVERABLE).catch((err) => console.error("[agent-deliver] trashing a bad upload failed:", rawMsg(err)));
      return { ok: false, error: FILE_INCOMPLETE, fileId: up.id };
    }
    return { ok: false, error: FILE_INCOMPLETE };
  } finally {
    clearTimeout(timer);
    // A stream that never reached the upload (refused folder, Drive error) is closed, not left open.
    if (body) await body.cancel().catch(() => {});
  }
}

/**
 * Saves one of a reply's large files to <client Drive root>/AI agents/<YYYY-MM-DD Files>/
 * and records where on the reply's `largeFiles` entry. Saving again replaces the same Drive file.
 */
export async function saveLargeFileToDrive(agencyId: string, messageId: string, name: string): Promise<DeliverResult> {
  const db = tenantDb(agencyId);
  const message = await db.agentChatMessage.findFirst({
    where: { id: messageId },
    select: { id: true, chatId: true, finishedAt: true, createdAt: true, largeFiles: true, chat: { select: { clientAccountId: true, agentKey: true } } },
  });
  if (!message) return { ok: false, error: NOT_FOUND };
  const clientAccountId = message.chat.clientAccountId;
  if (!clientAccountId) return { ok: false, error: NEEDS_CLIENT_CHAT };
  const entry = storedLargeFiles(message.largeFiles).find((f) => f.name === name);
  if (!entry) return { ok: false, error: FILE_MISSING };

  const res = await saveRunFileToDrive(agencyId, {
    clientAccountId,
    chatId: message.chatId,
    messageId: message.id,
    agentKey: message.chat.agentKey,
    name,
    folderName: deliverableFolderName(FILES_FOLDER, message.finishedAt ?? message.createdAt),
    ...(entry.driveFileId ? { fileId: entry.driveFileId } : {}),
  });
  if (!res.ok) {
    // A bad upload in place was trashed: stop offering its old link (the id stays, so a retry restores it).
    if (res.fileId && entry.driveUrl) await setLargeFileDrive(db, message.id, name, { driveUrl: null });
    return { ok: false, error: res.error };
  }
  await setLargeFileDrive(db, message.id, name, { driveFileId: res.fileId ?? null, driveUrl: res.url });
  return { ok: true, url: res.url };
}

/** Sets Drive fields on one `largeFiles` entry of a reply. */
async function setLargeFileDrive(
  db: ReturnType<typeof tenantDb>,
  messageId: string,
  name: string,
  fields: { driveFileId?: string | null; driveUrl: string | null },
): Promise<void> {
  // Re-read just before writing, so another file's save on the same reply isn't overwritten.
  const latest = await db.agentChatMessage.findFirst({ where: { id: messageId }, select: { largeFiles: true } });
  const raw = Array.isArray(latest?.largeFiles) ? (latest.largeFiles as Prisma.JsonArray) : [];
  const next = raw.map((e) =>
    e && typeof e === "object" && !Array.isArray(e) && (e as Prisma.JsonObject).name === name ? { ...(e as Prisma.JsonObject), ...fields } : e,
  );
  await db.agentChatMessage.updateMany({ where: { id: messageId }, data: { largeFiles: next as Prisma.InputJsonValue } });
}

/**
 * The client's own WordPress login (Blog settings), or null when it has none or can't be read. The
 * caller has already proven the client is its agency's; the login is an encrypted column tenantDb
 * never returns, so it is read here.
 */
export async function clientWpCreds(clientAccountId: string): Promise<WpCreds | null> {
  try {
    const config = await prisma.blogAutomationConfig.findUnique({
      where: { clientAccountId },
      select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
    });
    return config ? getBlogWpCreds(config) : null;
  } catch (e) {
    console.error("[agent-deliver] WordPress login unreadable:", rawMsg(e));
    return null;
  }
}

export { wpEditUrl };

const wpHtml = (markdown: string) => sanitizeBlogHtml(renderMarkdownToHtml(markdown));

/**
 * Makes a WordPress draft (never published) with the client's Blog-settings login. The caller has
 * proven the client is its agency's. Errors are the fixed public texts.
 */
export async function createWordPressDraftFor(
  clientAccountId: string,
  input: { type: "post" | "page"; title: string; markdown: string },
): Promise<{ ok: true; url: string; id: string } | { ok: false; error: string }> {
  const creds = await clientWpCreds(clientAccountId);
  if (!creds) return { ok: false, error: WP_NO_LOGIN };
  try {
    const draft = await wpCreateDraft(creds, { type: input.type, title: input.title, html: wpHtml(input.markdown) });
    // Never store "undefined": no numeric id means the draft can't be found again.
    if (!Number.isInteger(draft.id)) throw new Error("WordPress returned no post id");
    return { ok: true, url: draft.editUrl, id: String(draft.id) };
  } catch (e) {
    if (e instanceof OutboundBlockedError) return { ok: false, error: WP_OFF };
    console.error("[agent-deliver] WordPress draft failed:", rawMsg(e));
    return { ok: false, error: WP_FAILED };
  }
}

/** Changes the title and/or text of a WordPress post or page that is still a draft; anything else is refused. */
export async function updateWordPressDraftFor(
  clientAccountId: string,
  input: { id: string; type: "post" | "page"; title?: string; markdown?: string },
): Promise<DeliverResult> {
  const creds = await clientWpCreds(clientAccountId);
  if (!creds) return { ok: false, error: WP_NO_LOGIN };
  try {
    const draft = await wpUpdateDraft(creds, {
      type: input.type,
      id: input.id,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.markdown !== undefined ? { html: wpHtml(input.markdown) } : {}),
    });
    return { ok: true, url: draft.editUrl };
  } catch (e) {
    if (e instanceof OutboundBlockedError) return { ok: false, error: WP_OFF };
    if (e instanceof WpNotDraftError) return { ok: false, error: WP_NOT_DRAFT };
    console.error("[agent-deliver] WordPress draft update failed:", rawMsg(e));
    return { ok: false, error: WP_FAILED };
  }
}

/**
 * Saves a Google Doc to <client Drive root>/AI agents/<folder or "YYYY-MM-DD title">/. With
 * `fileId` it replaces that doc in place (same link). The caller has proven the client is its agency's.
 */
export async function saveGoogleDocFor(
  clientAccountId: string,
  agentKey: string,
  input: { title: string; markdown: string; folder?: string; fileId?: string },
  now: Date,
): Promise<DeliverResult & { fileId?: string }> {
  try {
    const dest = await agentDeliveryFolder(clientAccountId, agentKey, input.folder ?? deliverableFolderName(input.title, now));
    if (!dest) return { ok: false, error: NO_DRIVE_FOLDER_MESSAGE };
    const doc = await uploadReplace(dest.folderId, input.title, "text/html", Buffer.from(renderMarkdownToHtml(input.markdown), "utf8"), dest.owner, {
      convertTo: GOOGLE_DOC,
      ...AGENT_DELIVERABLE,
      ...(input.fileId ? { fileId: input.fileId } : {}),
    });
    return { ok: true, url: doc.url, fileId: doc.id };
  } catch (e) {
    if (e instanceof OutboundBlockedError) return { ok: false, error: DRIVE_OFF };
    console.error("[agent-deliver] Google Doc save failed:", rawMsg(e));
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

  if (row.wordpressPostId) {
    const creds = await clientWpCreds(row.clientAccountId);
    if (!creds) return { ok: false, error: WP_NO_LOGIN };
    return { ok: true, url: wpEditUrl(creds.siteUrl, row.wordpressPostId) };
  }

  const res = await createWordPressDraftFor(row.clientAccountId, {
    type: row.kind === "PAGE" ? "page" : "post",
    title: row.title,
    markdown: row.body,
  });
  if (!res.ok) return res;
  await tenantDb(agencyId).agentDeliverable.updateMany({ where: { id: row.id }, data: { wordpressPostId: res.id } });
  return { ok: true, url: res.url };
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
  // Loaded here, not at the top: the action executors import this file, and next-auth must not load with them.
  const { agencyUserName } = await import("@/lib/auth");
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
  // Actions have their own engine (actions/run.ts): approve, edit, dismiss.
  if (p.kind === "ACTION") return { ok: false, error: USE_APPROVE };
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

/** Dismisses a PENDING Brain update or task suggestion (with who and when). Nothing else changes. */
export async function dismissProposal(agencyId: string, proposalId: string, userId: string): Promise<DecideResult> {
  const db = tenantDb(agencyId);
  const p = await db.agentProposal.findFirst({ where: { id: proposalId }, select: { id: true, kind: true, status: true } });
  if (!p) return { ok: false, error: NOT_FOUND };
  if (p.kind === "ACTION") return { ok: false, error: USE_APPROVE };
  const res = await db.agentProposal.updateMany({
    where: { id: p.id, status: "PENDING" },
    data: { status: "DISMISSED", decidedById: userId, decidedAt: new Date() },
  });
  return res.count === 0 ? { ok: false, error: ALREADY_DECIDED } : { ok: true };
}
