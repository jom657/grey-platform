import prisma from "@/lib/prisma";
import { checkAndRecordRateLimit } from "./agent-send-rate-limit";

const MAX_BODY = 4000;
const CLAUDE_CODE_SUFFIX = " (via Claude Code)";

export type AgentSendCode =
  | "MISSING_TARGET"
  | "NOT_FOUND"
  | "NO_GROUP"
  | "AMBIGUOUS"
  | "RATE_LIMIT"
  | "WRONG_PROVIDER"
  | "BAD_BODY"
  | "SEND_FAILED";

export type AgentSendInput = {
  apiKey: {
    id: string;
    createdBy: { id: string; name: string | null; email: string };
  };
  clientId?: string;
  projectId?: string;
  body: string;
  mentions?: string[];
};

export type AgentSendResult =
  | { ok: true; messageId: string; groupName: string }
  | {
      ok: false;
      error: string;
      code: AgentSendCode;
      retryAfterSec?: number;
    };

function attributionName(createdBy: {
  name: string | null;
  email: string;
}): string {
  const bare =
    createdBy.name?.trim() || createdBy.email.split("@")[0] || "Team";
  return `${bare}${CLAUDE_CODE_SUFFIX}`;
}

/**
 * Send a WhatsApp message on behalf of an API key holder. Single source
 * of truth called from both the MCP tool and the REST endpoint.
 */
export async function sendViaAgentKey(
  input: AgentSendInput
): Promise<AgentSendResult> {
  const { apiKey, clientId, projectId, body, mentions } = input;

  // ── Provider gate ────────────────────────────────────────────────────
  const provider = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();
  if (provider !== "whapi") {
    return {
      ok: false,
      error: "Outbound is only available when WHATSAPP_PROVIDER=whapi",
      code: "WRONG_PROVIDER",
    };
  }

  // ── Body validation ──────────────────────────────────────────────────
  const text = body.trim();
  if (text.length === 0) {
    return { ok: false, error: "Message body is empty", code: "BAD_BODY" };
  }
  if (text.length > MAX_BODY) {
    return {
      ok: false,
      error: `Message body is too long (max ${MAX_BODY} chars)`,
      code: "BAD_BODY",
    };
  }

  // ── Target resolution ────────────────────────────────────────────────
  if (!clientId && !projectId) {
    return {
      ok: false,
      error: "Provide either clientId or projectId",
      code: "MISSING_TARGET",
    };
  }

  // Resolve project id from client if given
  let projectIdFromClient: string | undefined;
  if (clientId) {
    const client = await prisma.client.findUnique({
      where: { id: clientId },
      select: {
        id: true,
        name: true,
        projectLink: { select: { projectId: true } },
      },
    });
    if (!client) {
      return { ok: false, error: "Client not found", code: "NOT_FOUND" };
    }
    if (!client.projectLink) {
      return {
        ok: false,
        error: "Client has no linked project",
        code: "NO_GROUP",
      };
    }
    projectIdFromClient = client.projectLink.projectId;
  }

  // Ambiguity guard when both provided
  if (clientId && projectId) {
    const groupFromClient = await prisma.whatsappGroup.findUnique({
      where: { projectId: projectIdFromClient! },
    });
    const groupFromProject = await prisma.whatsappGroup.findUnique({
      where: { projectId },
    });
    if (!groupFromClient || !groupFromProject) {
      return {
        ok: false,
        error: "Project has no WhatsApp group linked",
        code: "NO_GROUP",
      };
    }
    if (groupFromClient.id !== groupFromProject.id) {
      return {
        ok: false,
        error: "clientId and projectId resolve to different groups",
        code: "AMBIGUOUS",
      };
    }
    // Same group — fall through with the resolved project.
  }

  const resolvedProjectId = (clientId ? projectIdFromClient : projectId)!;
  const group = await prisma.whatsappGroup.findUnique({
    where: { projectId: resolvedProjectId },
  });
  if (!group) {
    return {
      ok: false,
      error: "Project has no WhatsApp group linked",
      code: "NO_GROUP",
    };
  }

  // ── Rate limit ───────────────────────────────────────────────────────
  const rl = await checkAndRecordRateLimit(apiKey.id, group.id);
  if (!rl.ok) {
    return {
      ok: false,
      error: `Rate limit: ${
        rl.window === "min" ? "3/min" : "20/hour"
      } exceeded. Retry after ${rl.retryAfterSec}s.`,
      code: "RATE_LIMIT",
      retryAfterSec: rl.retryAfterSec,
    };
  }

  // ── Attribution + send ───────────────────────────────────────────────
  const senderName = attributionName(apiKey.createdBy);
  const conn = await prisma.whatsappConnection.findUnique({
    where: { id: "default" },
  });
  const senderPhone = conn?.phoneNumber ?? "";

  // Auto-extract @-mentions from the body when not explicitly provided.
  const extracted = (text.match(/@\+?\d{7,15}/g) ?? []).map((m) =>
    m.replace(/^@\+?/, "")
  );
  const allMentions = Array.from(
    new Set([...(mentions ?? []), ...extracted])
  );

  try {
    const { getProvider } = await import("@/lib/whatsapp/provider");
    const { broadcastMessage } = await import("@/lib/whatsapp/broadcaster");
    const prov = await getProvider();
    const { messageId } = await prov.sendTextToGroup({
      groupJid: group.waGroupId,
      body: text,
      mentions: allMentions.length > 0 ? allMentions : undefined,
    });

    const row = await prisma.whatsappMessage.create({
      data: {
        waMessageId: messageId,
        groupId: group.id,
        senderName,
        senderPhone,
        content: text,
        timestamp: new Date(),
        isTaskCreated: false,
        isOutbound: true,
      },
    });

    broadcastMessage(group.projectId, {
      id: row.id,
      senderName: row.senderName,
      content: row.content,
      timestamp: row.timestamp.toISOString(),
      isTaskCreated: false,
      isOutbound: true,
      taskId: null,
    });

    return { ok: true, messageId: row.id, groupName: group.name };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Send failed",
      code: "SEND_FAILED",
    };
  }
}

export type WaTarget = {
  clientId: string;
  clientName: string;
  projectId: string;
  projectName: string;
  groupName: string;
  groupJid: string;
  provider: "whapi" | "baileys";
};

/**
 * List clients whose linked project has a WhatsappGroup configured.
 * Ordered alphabetically by client name.
 */
export async function listClientsWithWhatsapp(): Promise<WaTarget[]> {
  const clients = await prisma.client.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      projectLink: {
        select: {
          project: {
            select: {
              id: true,
              name: true,
              whatsappGroup: { select: { name: true, waGroupId: true } },
            },
          },
        },
      },
    },
  });
  const provider = ((process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase() as
    | "whapi"
    | "baileys");
  const rows: WaTarget[] = [];
  for (const c of clients) {
    const project = c.projectLink?.project;
    const group = project?.whatsappGroup;
    if (!project || !group) continue;
    rows.push({
      clientId: c.id,
      clientName: c.name,
      projectId: project.id,
      projectName: project.name,
      groupName: group.name,
      groupJid: group.waGroupId,
      provider,
    });
  }
  return rows;
}
