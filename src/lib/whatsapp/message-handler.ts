import type { proto } from "@whiskeysockets/baileys";
import prisma from "@/lib/prisma";
import { broadcastMessage } from "./broadcaster";
import { getSocket } from "./connection";
import { generateTaskFromMessages } from "./ai-task-agent";
import { whiteLabelAgencyId } from "./group-policy";
import { outboundAllowed } from "@/lib/platform/outbound";

const CONTEXT_WINDOW = 5; // messages before and after the target to feed AI

export async function handleIncomingMessages({
  messages,
  type,
}: {
  messages: proto.IWebMessageInfo[];
  type: string;
}) {
  if (type !== "notify") return;

  for (const msg of messages) {
    try {
      if (!msg.key) continue;

      const remoteJid = msg.key.remoteJid ?? "";

      // Only handle group messages
      if (!remoteJid.endsWith("@g.us")) continue;

      console.log(`[WA-MSG] Incoming group message from ${remoteJid} (fromMe=${msg.key.fromMe})`);

      const waGroupId = remoteJid;
      const group = await prisma.whatsappGroup.findUnique({ where: { waGroupId } });
      if (!group) {
        console.log(`[WA-MSG] Group ${waGroupId} not linked to any project — skipping`);
        continue;
      }

      // A white-label group belongs to its agency's number, never ours: ignore
      // it entirely (no stored message, no /task, no reply from our socket).
      if ((await whiteLabelAgencyId(group.projectId)) !== null) continue;

      console.log(`[WA-MSG] Matched project ${group.projectId}`);

      // ── 📌 / 📍 reaction → create task ───────────────────────────────
      // Accept both pushpin variants (U+1F4CC and U+1F4CD) — they look
      // nearly identical on many keyboards and users reach for whichever.
      const reactionMsg = msg.message?.reactionMessage;
      if (reactionMsg) {
        console.log(`[WA-MSG] Reaction "${reactionMsg.text}" received`);
        if (reactionMsg.text === "📌" || reactionMsg.text === "📍") {
          const targetWaMessageId = reactionMsg.key?.id;
          if (targetWaMessageId) {
            const targetMessage = await prisma.whatsappMessage.findFirst({
              where: { waMessageId: targetWaMessageId },
            });
            if (targetMessage && !targetMessage.isTaskCreated) {
              await createTaskFromMessage(
                group.projectId,
                group.id,
                targetMessage.id,
                targetMessage.content,
                targetMessage.timestamp,
                waGroupId,
                group.defaultSubprojectId ?? null
              );
            }
          }
        }
        continue; // reactions are never stored as messages themselves
      }

      const senderJid = msg.key.participant ?? "";
      const senderPhone = senderJid.split("@")[0];
      const senderName = msg.pushName ?? senderPhone;
      const waMessageId = msg.key.id ?? "";
      if (!waMessageId) continue;

      // Extract text content
      const content =
        msg.message?.conversation ??
        msg.message?.extendedTextMessage?.text ??
        msg.message?.ephemeralMessage?.message?.conversation ??
        "";

      if (!content.trim()) {
        console.log(`[WA-MSG] Empty content (type=${Object.keys(msg.message ?? {}).join(",")||"none"}) — skipping`);
        continue;
      }

      console.log(`[WA-MSG] Saving message from "${senderName}": "${content.slice(0, 60)}..."`);

      // Upsert message (idempotent)
      const saved = await prisma.whatsappMessage.upsert({
        where: { waMessageId },
        create: {
          waMessageId,
          groupId: group.id,
          senderName,
          senderPhone,
          content,
          timestamp: new Date(Number(msg.messageTimestamp) * 1000),
        },
        update: {}, // already saved — skip
      });

      broadcastMessage(group.projectId, {
        id: saved.id,
        senderName: saved.senderName,
        content: saved.content,
        timestamp: saved.timestamp.toISOString(),
        isTaskCreated: saved.isTaskCreated,
        taskId: saved.taskId,
      });

      console.log(`[WA-MSG] Broadcast message ${saved.id} to project ${group.projectId}`);

      // ── /task detection ───────────────────────────────────────────────────
      if (content.trim().toLowerCase() === "/task") {
        const quoted =
          msg.message?.extendedTextMessage?.contextInfo?.quotedMessage
            ?.conversation ??
          msg.message?.extendedTextMessage?.contextInfo?.quotedMessage
            ?.extendedTextMessage?.text;

        if (quoted?.trim()) {
          await createTaskFromMessage(
            group.projectId,
            group.id,
            saved.id,
            quoted.trim(),
            saved.timestamp,
            waGroupId,
            group.defaultSubprojectId ?? null
          );
        }
      }
    } catch (err) {
      console.error("[WhatsApp] failed to process message:", err);
    }
  }
}

/** "Task created" reply in the group. Non-fatal; refused in safe mode. */
export async function sendTaskConfirmation(
  sock: { sendMessage: (jid: string, content: { text: string }) => Promise<unknown> },
  waGroupId: string,
  text: string
): Promise<void> {
  if (!outboundAllowed("whatsapp", waGroupId)) return;
  await sock.sendMessage(waGroupId, { text }).catch(() => {});
}

export async function createTaskFromMessage(
  projectId: string,
  groupId: string,
  messageId: string,
  rawContent: string,
  targetTimestamp: Date,
  waGroupId: string,
  defaultSubprojectId: string | null
) {
  // Resolve target subproject + landing column. Two paths:
  //   (a) Admin picked a specific subproject in Project Settings → WhatsApp.
  //       Use that subproject's first column.
  //   (b) No explicit pick (defaultSubprojectId === null). The UI labels
  //       this option "Client Requests (default, auto-created)" so route
  //       through ensureClientRequestsSubproject which lazy-creates the
  //       subproject + 4 columns and tells us where 'New' lives.
  let targetSubprojectId: string;
  let targetColumnId: string;

  if (defaultSubprojectId) {
    const subproject = await prisma.subproject.findFirst({
      where: { id: defaultSubprojectId },
      include: { columns: { orderBy: { position: "asc" }, take: 1 } },
    });
    const column = subproject?.columns[0];
    if (!subproject || !column) {
      console.warn(
        `[WhatsApp] configured subproject ${defaultSubprojectId} not found or has no columns — skipping task creation`
      );
      return;
    }
    targetSubprojectId = subproject.id;
    targetColumnId = column.id;
  } else {
    try {
      const { ensureClientRequestsSubproject } = await import(
        "@/lib/client-tickets/ensure-subproject"
      );
      const ensured = await ensureClientRequestsSubproject(projectId);
      targetSubprojectId = ensured.subprojectId;
      targetColumnId = ensured.newColumnId;
    } catch (err) {
      console.warn(
        "[WhatsApp] failed to ensure Client Requests subproject — skipping task creation:",
        err instanceof Error ? err.message : err
      );
      return;
    }
  }

  // Fetch project owner and last task position in parallel
  const [project, lastTask] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { ownerId: true } }),
    prisma.task.findFirst({ where: { columnId: targetColumnId }, orderBy: { position: "desc" }, select: { position: true } }),
  ]);
  if (!project) return;

  // ── AI enrichment ────────────────────────────────────────────────────────
  // Fetch surrounding messages for context
  const [before, after] = await Promise.all([
    prisma.whatsappMessage.findMany({
      where: { groupId, timestamp: { lte: targetTimestamp } },
      orderBy: { timestamp: "desc" },
      take: CONTEXT_WINDOW,
      select: { senderName: true, content: true, timestamp: true },
    }),
    prisma.whatsappMessage.findMany({
      where: { groupId, timestamp: { gt: targetTimestamp } },
      orderBy: { timestamp: "asc" },
      take: CONTEXT_WINDOW,
      select: { senderName: true, content: true, timestamp: true },
    }),
  ]);

  const surroundingMessages = [...before.reverse(), ...after];
  const targetMessage = { senderName: "", content: rawContent, timestamp: targetTimestamp };

  const ai = await generateTaskFromMessages(targetMessage, surroundingMessages);

  // Title fallback: short slice + ellipsis if AI is unavailable. The full
  // message always ends up in the description below, so we don't lose info.
  const fallbackTitle =
    rawContent.length > 80 ? rawContent.slice(0, 80).trimEnd() + "…" : rawContent;
  const bareTitle = ai?.title ?? fallbackTitle;
  // Prefix so tasks originating from WhatsApp are visually distinct at
  // a glance on the board — "WA -> " points at the summary/original message.
  const title = `WA -> ${bareTitle}`;

  // Description ALWAYS preserves the original WhatsApp message verbatim
  // (as a blockquote). When AI succeeds, its narrative description is
  // prepended above the original. When AI is unavailable, the raw message
  // is still the description so nothing is lost.
  const originalBlock = `**Original message:**\n> ${rawContent.replace(/\n/g, "\n> ")}`;
  const description = ai?.description
    ? `${ai.description}\n\n${originalBlock}`
    : originalBlock;

  const subtaskTitles = ai?.subtasks ?? [];

  if (!ai) {
    console.warn(
      "[WhatsApp AI] enrichment returned null — task created with raw fallback title and original-message description"
    );
  }

  // ── Create task + subtasks ───────────────────────────────────────────────
  const task = await prisma.task.create({
    data: {
      title,
      description: description || undefined,
      columnId: targetColumnId,
      projectId,
      subprojectId: targetSubprojectId,
      creatorId: project.ownerId,
      position: (lastTask?.position ?? 0) + 1000,
      subtasks: subtaskTitles.length > 0
        ? {
            create: subtaskTitles.map((t, i) => ({
              title: t,
              position: (i + 1) * 1000,
              completed: false,
            })),
          }
        : undefined,
    },
  });

  await prisma.whatsappMessage.update({
    where: { id: messageId },
    data: { isTaskCreated: true, taskId: task.id },
  });

  // Confirm in WhatsApp GC — mention subtasks if any were created
  const sock = getSocket();
  if (sock) {
    const subtaskNote = subtaskTitles.length > 0
      ? ` with ${subtaskTitles.length} subtask${subtaskTitles.length > 1 ? "s" : ""}`
      : "";
    await sendTaskConfirmation(sock, waGroupId, `✅ Task created${subtaskNote}: *${title.slice(0, 100)}*`);
  }

  // Re-fetch and broadcast the updated message so clients get complete data
  const updated = await prisma.whatsappMessage.findUnique({ where: { id: messageId } });
  if (updated) {
    broadcastMessage(projectId, {
      id: updated.id,
      senderName: updated.senderName,
      content: updated.content,
      timestamp: updated.timestamp.toISOString(),
      isTaskCreated: true,
      taskId: updated.taskId,
    });
  }
}
