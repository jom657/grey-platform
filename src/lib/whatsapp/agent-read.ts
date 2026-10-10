import prisma from "@/lib/prisma";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export type AgentReadCode = "MISSING_TARGET" | "NOT_FOUND" | "NO_GROUP" | "AMBIGUOUS" | "BAD_INPUT";

export type AgentReadInput = {
  clientId?: string;
  projectId?: string;
  /** Only messages at or after this time (ISO date or datetime). */
  since?: string;
  /** Only messages strictly before this time — pass the previous page's `nextBefore` to page back. */
  before?: string;
  /** Case-insensitive substring match on the message text. */
  search?: string;
  limit?: number;
};

export type AgentReadMessage = {
  id: string;
  timestamp: string;
  senderName: string;
  senderPhone: string;
  /** true = sent from MagnetOS / the agency number. */
  isOutbound: boolean;
  content: string;
  media: { type: string; mimeType: string | null; filename: string | null; url: string | null } | null;
  /** The task created from this message (/task or 📌), if any. */
  taskId: string | null;
};

export type AgentReadResult =
  | {
      ok: true;
      groupName: string;
      projectId: string;
      /** Oldest → newest, the newest `limit` messages matching the filters. */
      messages: AgentReadMessage[];
      hasMore: boolean;
      /** Pass as `before` to get the next older page (null when there is none). */
      nextBefore: string | null;
    }
  | { ok: false; error: string; code: AgentReadCode };

function parseTime(value: string | undefined, field: string): Date | null | { error: string } {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? { error: `${field} is not a valid date` } : d;
}

/** The WhatsApp group for a client (via its linked project) or a project; same rules as sendViaAgentKey. */
async function resolveGroup(
  clientId: string | undefined,
  projectId: string | undefined,
): Promise<{ ok: true; group: { id: string; name: string; projectId: string } } | Extract<AgentReadResult, { ok: false }>> {
  if (!clientId && !projectId) {
    return { ok: false, error: "Provide either clientId or projectId", code: "MISSING_TARGET" };
  }
  let resolvedProjectId = projectId;
  if (clientId) {
    const client = await prisma.client.findUnique({
      where: { id: clientId },
      select: { projectLink: { select: { projectId: true } } },
    });
    if (!client) return { ok: false, error: "Client not found", code: "NOT_FOUND" };
    if (!client.projectLink) return { ok: false, error: "Client has no linked project", code: "NO_GROUP" };
    if (projectId && client.projectLink.projectId !== projectId) {
      const [a, b] = await Promise.all([
        prisma.whatsappGroup.findUnique({ where: { projectId: client.projectLink.projectId }, select: { id: true } }),
        prisma.whatsappGroup.findUnique({ where: { projectId }, select: { id: true } }),
      ]);
      if (!a || !b) return { ok: false, error: "Project has no WhatsApp group linked", code: "NO_GROUP" };
      if (a.id !== b.id) {
        return { ok: false, error: "clientId and projectId resolve to different groups", code: "AMBIGUOUS" };
      }
    }
    resolvedProjectId = client.projectLink.projectId;
  }
  const group = await prisma.whatsappGroup.findUnique({
    where: { projectId: resolvedProjectId },
    select: { id: true, name: true, projectId: true },
  });
  if (!group) return { ok: false, error: "Project has no WhatsApp group linked", code: "NO_GROUP" };
  return { ok: true, group };
}

/**
 * Read a client's WhatsApp group messages from MagnetOS's own log (the
 * WhatsappMessage rows the inbound handler and every send already write).
 * Read-only: never calls WhatsApp, never marks anything read. Backs the
 * `read_whatsapp_messages` MCP tool.
 */
export async function readViaAgentKey(input: AgentReadInput): Promise<AgentReadResult> {
  const since = parseTime(input.since, "since");
  if (since && "error" in since) return { ok: false, error: since.error, code: "BAD_INPUT" };
  const before = parseTime(input.before, "before");
  if (before && "error" in before) return { ok: false, error: before.error, code: "BAD_INPUT" };
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT);

  const target = await resolveGroup(input.clientId, input.projectId);
  if (!target.ok) return target;
  const { group } = target;

  const search = input.search?.trim();
  const timestamp = since || before ? { ...(since ? { gte: since } : {}), ...(before ? { lt: before } : {}) } : undefined;
  const rows = await prisma.whatsappMessage.findMany({
    where: {
      groupId: group.id,
      ...(timestamp ? { timestamp } : {}),
      ...(search ? { content: { contains: search, mode: "insensitive" as const } } : {}),
    },
    orderBy: [{ timestamp: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: {
      id: true,
      timestamp: true,
      senderName: true,
      senderPhone: true,
      isOutbound: true,
      content: true,
      mediaType: true,
      mediaMimeType: true,
      mediaFilename: true,
      mediaUrl: true,
      taskId: true,
    },
  });

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  return {
    ok: true,
    groupName: group.name,
    projectId: group.projectId,
    messages: page.map((m) => ({
      id: m.id,
      timestamp: m.timestamp.toISOString(),
      senderName: m.senderName,
      senderPhone: m.senderPhone,
      isOutbound: m.isOutbound,
      content: m.content,
      media: m.mediaType
        ? { type: m.mediaType, mimeType: m.mediaMimeType, filename: m.mediaFilename, url: m.mediaUrl }
        : null,
      taskId: m.taskId,
    })),
    hasMore,
    nextBefore: hasMore && page.length > 0 ? page[0].timestamp.toISOString() : null,
  };
}
