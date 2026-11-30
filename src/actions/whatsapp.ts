"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getPlatformBrand } from "@/lib/platform/brand";
import { rejectIfClient } from "@/lib/role-guards";
import { connect, disconnect, getStatus } from "@/lib/whatsapp/connection";
import { getProvider, getProviderForProject } from "@/lib/whatsapp/provider";
import { groupAllowsManualSend, WHITE_LABEL_READ_ONLY } from "@/lib/whatsapp/group-policy";
import type { ReconcileResult } from "@/lib/whatsapp/reconcile";
import { ensureClientRequestsSubproject } from "@/lib/client-tickets/ensure-subproject";
import { revalidatePath } from "next/cache";

// Resolve the subproject WhatsApp tasks should land in. An explicit pick wins;
// otherwise default to the project's "Client Requests" subproject, creating it
// on the fly so the default always points at a real bucket.
async function resolveWhatsappSubprojectId(
  projectId: string,
  picked?: string | null
): Promise<string> {
  if (picked) return picked;
  const { subprojectId } = await ensureClientRequestsSubproject(projectId);
  return subprojectId;
}

// ── Connection ────────────────────────────────────────────────────────────

export async function getWhatsappStatus() {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };
  return getStatus();
}

export async function initiateWhatsappConnect() {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") return { error: "Forbidden" };

  await connect();
  return { success: true };
}

export async function disconnectWhatsapp() {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") return { error: "Forbidden" };

  await disconnect();
  revalidatePath("/admin/whatsapp");
  return { success: true };
}

// ── Groups ────────────────────────────────────────────────────────────────

/** Groups on the number that serves this project; our own number if none is given. */
export async function getAvailableGroups(projectId?: string): Promise<
  { error: string } | { groups: { id: string; name: string }[] }
> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") return { error: "Forbidden" };

  try {
    const provider = projectId ? await getProviderForProject(projectId) : await getProvider();
    const groups = await provider.getGroups();
    if (groups.length === 0) {
      return { error: "WhatsApp not connected, or business number is not in any groups yet" };
    }
    return {
      groups: groups.map((g) => ({ id: g.jid, name: g.name })),
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Failed to fetch groups" };
  }
}

// ── Project Linking ───────────────────────────────────────────────────────

export async function linkGroupToProject(
  waGroupId: string,
  projectId: string,
  defaultSubprojectId?: string | null
): Promise<{ error?: string; success?: boolean }> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { ownerId: true },
    });
    if (project?.ownerId !== session.user.id) return { error: "Forbidden" };
  }

  // Look up the group's display name from the active provider.
  // Both Baileys and Whapi expose getGroups() — we fetch the full list and
  // find the matching JID. Falls back to the raw waGroupId if not found
  // (e.g. provider disconnected mid-link).
  let name = waGroupId;
  try {
    const provider = await getProviderForProject(projectId);
    const groups = await provider.getGroups();
    const match = groups.find((g) => g.jid === waGroupId);
    if (match) name = match.name;
  } catch (err) {
    console.warn("[WhatsApp] could not fetch group metadata:", err);
  }

  const resolvedSubprojectId = await resolveWhatsappSubprojectId(
    projectId,
    defaultSubprojectId
  );

  await prisma.whatsappGroup.upsert({
    where: { projectId },
    create: { waGroupId, name, projectId, defaultSubprojectId: resolvedSubprojectId },
    update: { waGroupId, name, defaultSubprojectId: resolvedSubprojectId },
  });

  revalidatePath(`/projects/${projectId}/settings`);
  revalidatePath(`/projects/${projectId}`);
  return { success: true };
}

export async function updateGroupDefaultSubproject(
  projectId: string,
  defaultSubprojectId: string | null
): Promise<{ error?: string; success?: boolean }> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { ownerId: true },
    });
    if (project?.ownerId !== session.user.id) return { error: "Forbidden" };
  }

  const resolvedSubprojectId = await resolveWhatsappSubprojectId(
    projectId,
    defaultSubprojectId
  );

  await prisma.whatsappGroup.update({
    where: { projectId },
    data: { defaultSubprojectId: resolvedSubprojectId },
  });

  revalidatePath(`/projects/${projectId}/settings`);
  revalidatePath(`/projects/${projectId}`);
  return { success: true };
}

export async function unlinkGroupFromProject(
  projectId: string
): Promise<{ error?: string; success?: boolean }> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { ownerId: true },
    });
    if (project?.ownerId !== session.user.id) return { error: "Forbidden" };
  }

  await prisma.whatsappGroup.deleteMany({ where: { projectId } });
  revalidatePath(`/projects/${projectId}/settings`);
  return { success: true };
}

export async function getProjectWhatsappGroup(projectId: string) {
  const session = await auth();
  if (!session?.user) return null;
  // CLIENT users must never see the WhatsApp surface.
  if (!(await rejectIfClient()).ok) return null;
  const group = await prisma.whatsappGroup.findUnique({ where: { projectId } });
  return group && { ...group, canSend: await groupAllowsManualSend(projectId) };
}

export async function getProjectSubprojects(projectId: string) {
  const session = await auth();
  if (!session?.user) return [];
  return prisma.subproject.findMany({
    where: { projectId },
    orderBy: { position: "asc" },
    select: { id: true, name: true },
  });
}

// ── Messages ──────────────────────────────────────────────────────────────

export async function getWhatsappMessages(
  projectId: string,
  limit = 20,
  beforeId?: string
) {
  const session = await auth();
  if (!session?.user) return { messages: [], hasMore: false };
  if (!(await rejectIfClient()).ok) return { messages: [], hasMore: false };

  const group = await prisma.whatsappGroup.findUnique({ where: { projectId } });
  if (!group) return { messages: [], hasMore: false };

  // Newest-first page for fast open, with a keyset cursor for "load older"
  // (beforeId = oldest message currently loaded). Fetch one extra to know if
  // more exist. Returned ascending (oldest→newest) for chat display.
  const rows = await prisma.whatsappMessage.findMany({
    where: { groupId: group.id },
    orderBy: [{ timestamp: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(beforeId ? { cursor: { id: beforeId }, skip: 1 } : {}),
  });
  const hasMore = rows.length > limit;
  const page = (hasMore ? rows.slice(0, limit) : rows).reverse();
  return { messages: page, hasMore };
}

// ── Outbound send (Whapi provider) ───────────────────────────────────────

const MAX_BODY = 4000;

export async function sendWhatsappMessage(
  projectId: string,
  body: string,
  options?: { mentions?: string[] }
): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  // Provider gate
  const provider = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();
  if (provider !== "whapi") {
    return {
      ok: false,
      error: "Outbound is only available when WHATSAPP_PROVIDER=whapi",
    };
  }

  // Auth
  const session = await auth();
  if (!session?.user) return { ok: false, error: "Unauthorized" };
  if (!(await rejectIfClient()).ok) return { ok: false, error: "Forbidden" };
  if (!(await groupAllowsManualSend(projectId))) return { ok: false, error: WHITE_LABEL_READ_ONLY };

  // Validation
  const text = body.trim();
  if (text.length === 0) return { ok: false, error: "Message body is empty" };
  if (text.length > MAX_BODY) {
    return { ok: false, error: `Message body is too long (max ${MAX_BODY} chars)` };
  }

  // Project membership
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { members: { select: { id: true } } },
  });
  if (!project) return { ok: false, error: "Project not found" };
  const isMember =
    project.ownerId === session.user.id ||
    project.members.some((m: { id: string }) => m.id === session.user!.id);
  if (!isMember) return { ok: false, error: "Not a member of this project" };

  // Resolve linked group
  const group = await prisma.whatsappGroup.findUnique({ where: { projectId } });
  if (!group) {
    return { ok: false, error: "No WhatsApp group linked to this project" };
  }

  // Resolve sender phone (from singleton connection row)
  const conn = await prisma.whatsappConnection.findUnique({
    where: { id: "default" },
  });
  const senderPhone = conn?.phoneNumber ?? "";

  // Send via active provider
  try {
    const { broadcastMessage } = await import("@/lib/whatsapp/broadcaster");

    const prov = await getProviderForProject(projectId);

    // Auto-extract @-mentions from the body if not explicitly provided.
    // Matches @ followed by 7-15 digits with optional country-code +.
    const extracted = (text.match(/@\+?\d{7,15}/g) ?? []).map((m) =>
      m.replace(/^@\+?/, "")
    );
    const allMentions = Array.from(
      new Set([...(options?.mentions ?? []), ...extracted])
    );

    const { messageId } = await prov.sendTextToGroup({
      groupJid: group.waGroupId,
      body: text,
      mentions: allMentions.length > 0 ? allMentions : undefined,
    });

    const row = await prisma.whatsappMessage.create({
      data: {
        waMessageId: messageId,
        groupId: group.id,
        senderName: `${session.user.name ?? "Team"} (via ${getPlatformBrand().name})`,
        senderPhone,
        content: text,
        timestamp: new Date(),
        isTaskCreated: false,
        isOutbound: true,
      },
    });

    broadcastMessage(projectId, {
      id: row.id,
      senderName: row.senderName,
      content: row.content,
      timestamp: row.timestamp.toISOString(),
      isTaskCreated: false,
      taskId: null,
    });

    return { ok: true, messageId: row.id };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Send failed",
    };
  }
}

// ── Whapi admin actions ──────────────────────────────────────────────────

async function requireAdmin() {
  const session = await auth();
  if (!session?.user) return null;
  const u = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  return u?.role === "ADMIN" ? session.user : null;
}

export async function saveWhapiToken(
  token: string
): Promise<{ ok: boolean; error?: string }> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Unauthorized" };

  const trimmed = token.trim();
  if (trimmed.length < 20) {
    return {
      ok: false,
      error: "Token looks too short — double-check the value from Whapi.Cloud.",
    };
  }

  try {
    const { encryptKey } = await import("@/lib/agents/security/crypto");
    const enc = encryptKey(trimmed);
    await prisma.whatsappConnection.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        whapiTokenEnc: enc,
        providerType: "WHAPI",
      },
      update: { whapiTokenEnc: enc, providerType: "WHAPI" },
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Save failed" };
  }
}

export async function getWhapiSetupStatus() {
  const admin = await requireAdmin();
  if (!admin) return null;

  const row = await prisma.whatsappConnection.findUnique({
    where: { id: "default" },
  });
  const lastSync = await prisma.whatsappGroup.aggregate({
    _max: { syncedAt: true },
    _count: { _all: true },
  });
  return {
    hasToken: !!row?.whapiTokenEnc,
    webhookSecretConfigured: !!process.env.WHAPI_WEBHOOK_SECRET,
    webhookUrl: `${process.env.NEXT_PUBLIC_APP_URL ?? ""}/api/whatsapp/webhook`,
    providerEnv: (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase(),
    phoneNumber: row?.phoneNumber ?? null,
    status: row?.status ?? "DISCONNECTED",
    linkedGroupCount: lastSync._count._all,
    lastReconciledAt: lastSync._max.syncedAt?.toISOString() ?? null,
  };
}

// ── Reconcile missed messages ─────────────────────────────────────────────

export async function reconcileWhatsappMessages(): Promise<
  | { ok: true; result: ReconcileResult }
  | { ok: false; error: string }
> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Unauthorized" };

  if ((process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase() !== "whapi") {
    return { ok: false, error: "Reconcile needs the Whapi provider (WHATSAPP_PROVIDER=whapi)." };
  }

  try {
    const { reconcileWhatsappGroups } = await import("@/lib/whatsapp/reconcile");
    const result = await reconcileWhatsappGroups();
    revalidatePath("/admin/whatsapp");
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Reconcile failed" };
  }
}

export async function getWhapiPairingQrAction(): Promise<{
  ok: boolean;
  qrPng?: string;
  error?: string;
}> {
  const admin = await requireAdmin();
  if (!admin) return { ok: false, error: "Unauthorized" };

  try {
    const { getProvider } = await import("@/lib/whatsapp/provider");
    const provider = await getProvider();
    const qr = await provider.getPairingQr();
    if (!qr) return { ok: true }; // already paired
    return { ok: true, qrPng: qr.qrPng };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to fetch QR",
    };
  }
}

// ── Pin a message from MagnetOS → create task ────────────────────────────

export async function pinWhatsappMessage(
  whatsappMessageId: string
): Promise<{ ok: true; taskId?: string } | { ok: false; error: string }> {
  const session = await auth();
  if (!session?.user) return { ok: false, error: "Unauthorized" };
  if (!(await rejectIfClient()).ok) return { ok: false, error: "Forbidden" };

  const message = await prisma.whatsappMessage.findUnique({
    where: { id: whatsappMessageId },
    include: { group: true },
  });
  if (!message) return { ok: false, error: "Message not found" };
  if (!(await groupAllowsManualSend(message.group.projectId))) {
    return { ok: false, error: WHITE_LABEL_READ_ONLY };
  }
  if (message.isTaskCreated) {
    return { ok: true, taskId: message.taskId ?? undefined };
  }

  // Project membership
  const project = await prisma.project.findUnique({
    where: { id: message.group.projectId },
    include: { members: { select: { id: true } } },
  });
  if (!project) return { ok: false, error: "Project not found" };
  const isMember =
    project.ownerId === session.user.id ||
    project.members.some((m: { id: string }) => m.id === session.user!.id);
  if (!isMember) return { ok: false, error: "Not a member of this project" };

  // ORDER MATTERS: create the task FIRST, then send the WA reaction.
  //
  // If we sent the reaction first, Whapi would echo it back as a
  // from_me webhook — and our webhook handler would race the action's
  // own createTaskFromMessage call, sometimes producing 2 tasks for a
  // single pin click. Creating the task first sets
  // whatsappMessage.isTaskCreated=true, so the echoed webhook sees the
  // already-pinned state and bails at the target.isTaskCreated check.
  let taskId: string | undefined;
  try {
    const { createTaskFromMessage } = await import("@/lib/whatsapp/message-handler");
    await createTaskFromMessage(
      message.group.projectId,
      message.group.id,
      message.id,
      message.content,
      message.timestamp,
      message.group.waGroupId,
      message.group.defaultSubprojectId ?? null
    );
    const refreshed = await prisma.whatsappMessage.findUnique({
      where: { id: message.id },
      select: { taskId: true },
    });
    taskId = refreshed?.taskId ?? undefined;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Task creation failed",
    };
  }

  // Now the task exists — send the 📌 reaction so other GC participants
  // see the acknowledgement on their WhatsApp. Best-effort: if Whapi's
  // reaction endpoint fails, the task is already created so nothing is
  // lost.
  try {
    const provider = await getProviderForProject(message.group.projectId);
    await provider.sendReaction({
      groupJid: message.group.waGroupId,
      messageId: message.waMessageId,
      emoji: "📌",
    });
  } catch (err) {
    console.warn(
      "[pinWhatsappMessage] WA reaction failed (task already created, safe to ignore):",
      err instanceof Error ? err.message : err
    );
  }

  return { ok: true, taskId };
}

// ── Group participants (for @-mention picker) ────────────────────────────

export async function getProjectGroupParticipants(
  projectId: string
): Promise<Array<{ jid: string; name: string; phone: string }>> {
  const session = await auth();
  if (!session?.user) return [];
  if (!(await rejectIfClient()).ok) return [];

  // Gate: any project member (same as chat panel access).
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { members: { select: { id: true } } },
  });
  if (!project) return [];
  const isMember =
    project.ownerId === session.user.id ||
    project.members.some((m: { id: string }) => m.id === session.user!.id);
  if (!isMember) return [];

  const group = await prisma.whatsappGroup.findUnique({ where: { projectId } });
  if (!group) return [];

  try {
    const provider = await getProviderForProject(projectId);
    return await provider.getGroupParticipants(group.waGroupId);
  } catch {
    return [];
  }
}
