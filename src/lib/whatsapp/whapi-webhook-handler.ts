import prisma from "@/lib/prisma";
import { broadcastMessage } from "./broadcaster";
import { markConnectionBroken, markConnectionHealthy } from "@/lib/agencies/connections";
import { notifyDiscord } from "@/lib/notifications/discord";
import { createTaskFromMessage } from "./message-handler";
import { whiteLabelAgencyId } from "./group-policy";

interface WhapiMedia {
  id?: string;
  link?: string;
  mime_type?: string;
  filename?: string;
  caption?: string;
}

export interface WhapiMessage {
  id: string;
  from_me?: boolean;
  chat_id: string; // group JID, ends with @g.us
  from?: string; // sender JID
  from_name?: string;
  text?: { body?: string };
  /** Media payloads — present when type is image/document/etc. */
  image?: WhapiMedia;
  document?: WhapiMedia;
  /**
   * Legacy reaction shape — kept for forward-compat. The current Whapi
   * tier ships reactions under `action` (see below) but older payloads
   * or other providers may still use this.
   */
  reaction?: { emoji?: string; message_id?: string };
  /**
   * Whapi's current reaction shape. The message comes through with
   * type='action' and the reaction details under `action`:
   *   { type: 'reaction', emoji: '📌', target: '<target-message-id>' }
   */
  action?: {
    type?: string;
    emoji?: string;
    target?: string;
  };
  context?: { quoted_id?: string; quoted_content?: { body?: string } };
  /**
   * Reactions attached to the message. Only present on history reads
   * (GET /messages/list), where reactions come folded onto their target
   * instead of as separate `action` messages.
   */
  reactions?: Array<{ emoji?: string }>;
  timestamp: number; // unix seconds
  type: string; // "text", "image", "document", "action" (reactions), ...
}

/** What happened to one message: newly stored, already stored, or ignored. */
export type WhapiMessageOutcome = "stored" | "duplicate" | "skipped";

interface WhapiEvent {
  event?: string;
  channel_id?: string;
  messages?: WhapiMessage[];
  groups?: Array<{ id: string; name?: string; subject?: string }>;
  statuses?: Array<{ id?: string; status?: string; phone?: string }>;
}

/** Set when the event came from an agency's number, not our own. */
type EventSource = { agencyId?: string };

export async function handleWhapiEvent(event: WhapiEvent, source: EventSource = {}): Promise<void> {
  if (event.messages?.length) {
    for (const m of event.messages) {
      // No from_me filter here. Echoes of MagnetOS composer sends are
      // deduped by the unique constraint on waMessageId in the upsert
      // below; phone-side outbound and reactions need to fall through
      // so they create rows + trigger task creation.
      await handleIncomingMessage(m, source);
    }
  }

  if (event.groups?.length) {
    for (const g of event.groups) {
      await prisma.whatsappGroup.updateMany({
        where: { waGroupId: g.id },
        data: { name: g.name ?? g.subject ?? "Untitled" },
      });
    }
  }

  if (event.statuses?.length) {
    for (const s of event.statuses) {
      const status = mapWhapiStatus(s.status);
      if (source.agencyId) {
        await applyAgencyStatus(source.agencyId, s);
        continue;
      }
      if (status) {
        await prisma.whatsappConnection.upsert({
          where: { id: "default" },
          create: {
            id: "default",
            status,
            phoneNumber: s.phone ?? null,
            providerType: "WHAPI",
          },
          update: {
            status,
            providerType: "WHAPI",
            ...(s.phone ? { phoneNumber: s.phone } : {}),
          },
        });
      }
    }
  }
}

/**
 * An agency's number has its own connection; our row stays untouched. A broken
 * connection stops every lead, so only a real logout breaks it: "failed" can be
 * one message's delivery state, and a status with an id belongs to a message.
 */
async function applyAgencyStatus(
  agencyId: string,
  s: { id?: string; status?: string }
): Promise<void> {
  if (s.id) return;
  const v = (s.status ?? "").toLowerCase();
  if (["disconnected", "logged_out"].includes(v)) {
    const changed = await markConnectionBroken(agencyId, "WHATSAPP", "WhatsApp number disconnected");
    if (changed) {
      await notifyDiscord("agency-leads", {
        content: "An agency's WhatsApp number disconnected, so its call leads are waiting. Reconnect it under Settings → Agencies.",
      });
    }
  } else if (mapWhapiStatus(v) === "CONNECTED") {
    await markConnectionHealthy(agencyId, "WHATSAPP");
  }
}

function mapWhapiStatus(
  s: string | undefined
): "DISCONNECTED" | "QR_PENDING" | "CONNECTED" | null {
  if (!s) return null;
  const v = s.toLowerCase();
  if (["ready", "authenticated", "connected"].includes(v)) return "CONNECTED";
  if (["qr", "starting", "pairing"].includes(v)) return "QR_PENDING";
  if (["disconnected", "failed", "logged_out"].includes(v)) return "DISCONNECTED";
  return null;
}

/**
 * Store one Whapi message and run its triggers (/task, 📌). Safe to call
 * twice for the same message: the second call is a no-op, which is what
 * lets the reconcile replay history through this same path.
 */
export async function handleIncomingMessage(
  m: WhapiMessage,
  source: EventSource = {}
): Promise<WhapiMessageOutcome> {
  if (!m.chat_id.endsWith("@g.us")) return "skipped"; // group-only

  const group = await prisma.whatsappGroup.findUnique({
    where: { waGroupId: m.chat_id },
  });
  if (!group) return "skipped"; // not linked to any project

  // A group belongs to one number: its agency's, or ours for house clients. An
  // event from any other number is ignored, even if that number is in the group.
  const whiteLabelAgency = await whiteLabelAgencyId(group.projectId);
  if (whiteLabelAgency !== (source.agencyId ?? null)) return "skipped";
  // White-label groups are read only: their messages never create tasks.
  const createsTasks = whiteLabelAgency === null;

  // ── 📌 reaction → create task ─────────────────────────────────────────
  // Whapi sends reactions as `type=action` with the details under `action`:
  //   { type: 'reaction', emoji: '📌', target: '<target-message-id>' }
  // Older or alternative shapes use `m.reaction.{emoji,message_id}`. We
  // normalize both into one pair of locals before matching.
  const reactionEmoji =
    (m.action?.type === "reaction" ? m.action.emoji : undefined) ??
    m.reaction?.emoji;
  const reactionTargetId = m.action?.target ?? m.reaction?.message_id;

  if (reactionEmoji && reactionTargetId) {
    console.log(
      `[whapi-webhook] reaction received emoji=${reactionEmoji} target=${reactionTargetId}`
    );
    if (!isPinEmoji(reactionEmoji)) {
      console.log(
        `[whapi-webhook] reaction skipped — only 📌 or 📍 triggers task creation, got "${reactionEmoji}"`
      );
      return "skipped";
    }
    if (createsTasks) await createTaskForPinnedMessage(group, reactionTargetId);
    return "skipped"; // reactions are never stored as messages themselves
  }

  // Some Whapi tiers send non-📌 reactions through the same `action` path.
  // Bail here so reaction events never fall through into text-message
  // handling (which would create a stray empty row).
  if (m.action?.type === "reaction" || m.reaction) return "skipped";

  // Detect message kind: text, image, or document. Anything else is
  // skipped in v1 (audio, video, voice, stickers — future scope).
  const image = m.image;
  const document = m.document;
  const textBody = (m.text?.body ?? "").trim();
  const isImage = !!image && (image.link || image.id);
  const isDocument = !!document && (document.link || document.id);

  let mediaType: "image" | "document" | null = null;
  let mediaUrl: string | null = null;
  let mediaMimeType: string | null = null;
  let mediaFilename: string | null = null;
  let body = textBody;

  if (isImage) {
    mediaType = "image";
    mediaUrl = image.link ?? null;
    mediaMimeType = image.mime_type ?? "image/jpeg";
    body = image.caption?.trim() ?? "";
  } else if (isDocument) {
    mediaType = "document";
    mediaUrl = document.link ?? null;
    mediaMimeType = document.mime_type ?? "application/octet-stream";
    mediaFilename = document.filename ?? "document";
    body = document.caption?.trim() ?? "";
  }

  // For pure-text messages with empty body, skip.
  if (!mediaType && !body) return "skipped";

  // History reads fold 📌 reactions onto the message itself. A pin whose
  // own webhook was missed still becomes a task once the message is stored.
  const hasPin = createsTasks && (m.reactions ?? []).some((r) => isPinEmoji(r.emoji));

  // Already stored (webhook retry, composer echo, or a reconcile overlap):
  // don't re-broadcast, re-archive or re-run /task, which would duplicate.
  const existing = await prisma.whatsappMessage.findUnique({
    where: { waMessageId: m.id },
    select: { id: true },
  });
  if (existing) {
    if (hasPin) await createTaskForPinnedMessage(group, m.id);
    return "duplicate";
  }

  // from_me=true means the business number sent this. Two sources:
  //  (a) MagnetOS composer → already stored locally by send actions,
  //      the unique constraint on waMessageId here will dedup.
  //  (b) Team member typing directly on the business phone's WhatsApp →
  //      we want to capture this so the chat panel reflects the full
  //      conversation, not just composer-sent messages.
  const isOutbound = m.from_me === true;
  const senderName = m.from_name ?? m.from ?? (isOutbound ? "Team" : "Unknown");
  const senderPhone = (m.from ?? "").split("@")[0] ?? "";
  const ts = new Date(m.timestamp * 1000);

  try {
    const saved = await prisma.whatsappMessage.upsert({
      where: { waMessageId: m.id },
      create: {
        waMessageId: m.id,
        groupId: group.id,
        senderName,
        senderPhone,
        content: body,
        timestamp: ts,
        isOutbound,
        mediaType,
        mediaUrl,
        mediaMimeType,
        mediaFilename,
      },
      update: {}, // already saved — skip
    });

    broadcastMessage(group.projectId, {
      id: saved.id,
      senderName: saved.senderName,
      content: saved.content,
      timestamp: saved.timestamp.toISOString(),
      isTaskCreated: saved.isTaskCreated,
      isOutbound: saved.isOutbound,
      taskId: saved.taskId,
      mediaType: saved.mediaType,
      mediaUrl: saved.mediaUrl,
      mediaMimeType: saved.mediaMimeType,
      mediaFilename: saved.mediaFilename,
    });

    // ── Archive inbound media to Google Drive (fire-and-forget) ─────────
    // Whapi's media URLs can expire on some tiers. Re-upload the file to
    // the project's linked Drive folder so we have a permanent copy, then
    // patch mediaUrl on the message row and re-broadcast so open chat
    // panels swap in the Drive URL. Skips silently when the project has
    // no Drive folder configured.
    if (mediaType && mediaUrl && !isOutbound) {
      void import("./drive-archive").then(({ archiveWhatsappMediaToDrive }) =>
        archiveWhatsappMediaToDrive({
          messageId: saved.id,
          whapiUrl: mediaUrl,
          mimeType: mediaMimeType ?? "application/octet-stream",
          filename:
            mediaFilename ??
            `${mediaType}-${Date.now()}.${(mediaMimeType ?? "").split("/")[1] ?? "bin"}`,
          projectId: group.projectId,
        })
      );
    }

    // ── /task reply → create task ────────────────────────────────────────
    if (createsTasks && body.toLowerCase() === "/task") {
      const quoted = m.context?.quoted_content?.body;
      if (quoted?.trim()) {
        await createTaskFromMessage(
          group.projectId,
          group.id,
          saved.id,
          quoted.trim(),
          saved.timestamp,
          m.chat_id,
          group.defaultSubprojectId ?? null
        );
      }
    }

    if (hasPin) await createTaskForPinnedMessage(group, m.id);
    return "stored";
  } catch (err: unknown) {
    // Unique-constraint on waMessageId → duplicate, safe to ignore.
    const code = (err as { code?: string }).code;
    if (code !== "P2002") throw err;
    return "duplicate";
  }
}

// Accept both pushpin variants — 📌 (U+1F4CC) and 📍 (U+1F4CD). They look
// nearly identical on many keyboards and users reach for whichever surfaces
// first; both should create a task.
function isPinEmoji(emoji: string | undefined): boolean {
  return emoji === "📌" || emoji === "📍";
}

async function createTaskForPinnedMessage(
  group: { id: string; projectId: string; waGroupId: string; defaultSubprojectId: string | null },
  waMessageId: string
): Promise<void> {
  const target = await prisma.whatsappMessage.findUnique({
    where: { waMessageId },
  });
  if (!target) {
    console.warn(
      `[whapi-webhook] reaction target not in DB (waMessageId=${waMessageId}). ` +
        `The message was likely received before the webhook was wired up. ` +
        `React to a newer message to test, or pin via the chat panel.`
    );
    return;
  }
  if (target.isTaskCreated) {
    console.log(
      `[whapi-webhook] reaction target already has a task (taskId=${target.taskId}) — skipping duplicate`
    );
    return;
  }
  console.log(
    `[whapi-webhook] creating task from pinned message id=${target.id} project=${group.projectId}`
  );
  await createTaskFromMessage(
    group.projectId,
    group.id,
    target.id,
    target.content,
    target.timestamp,
    group.waGroupId,
    group.defaultSubprojectId ?? null
  );
  console.log(`[whapi-webhook] task creation complete for message ${target.id}`);
}
