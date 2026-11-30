import prisma from "@/lib/prisma";
import { getAgencyForProject } from "@/lib/agencies/agency";
import { houseBrandName } from "@/lib/platform/brand";
import { checkAndRecordRateLimit } from "./agent-send-rate-limit";
import { groupAllowsManualSend, WHITE_LABEL_READ_ONLY } from "./group-policy";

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
  | "SEND_FAILED"
  | "WHITE_LABEL_BLOCKED"
  | "NOT_WHITE_LABEL";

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

  if (!(await groupAllowsManualSend(resolvedProjectId))) {
    return { ok: false, error: WHITE_LABEL_READ_ONLY, code: "WHITE_LABEL_BLOCKED" };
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

  return deliverToGroup({ group, body: text, senderName, senderPhone, mentions: allMentions });
}

export type GroupRow = {
  id: string;
  waGroupId: string;
  name: string;
  projectId: string;
};

/**
 * Low-level send: post to a resolved WhatsApp group, persist the outbound
 * WhatsappMessage row, and broadcast it over SSE. Shared by the API-key send
 * path (sendViaAgentKey) and the engine/system send path
 * (sendSystemMessageToProject). Callers own their own gating (provider,
 * attribution, rate limit) before calling this.
 */
export async function deliverToGroup(params: {
  group: GroupRow;
  body: string;
  senderName: string;
  senderPhone: string;
  mentions?: string[];
}): Promise<AgentSendResult> {
  const { group, body, senderName, senderPhone, mentions } = params;
  try {
    const { getProviderForProject } = await import("@/lib/whatsapp/provider");
    const { broadcastMessage } = await import("@/lib/whatsapp/broadcaster");
    const prov = await getProviderForProject(group.projectId);
    const { messageId } = await prov.sendTextToGroup({
      groupJid: group.waGroupId,
      body,
      mentions: mentions && mentions.length > 0 ? mentions : undefined,
    });

    let row;
    try {
      row = await prisma.whatsappMessage.create({
        data: {
          waMessageId: messageId,
          groupId: group.id,
          senderName,
          senderPhone,
          content: body,
          timestamp: new Date(),
          isTaskCreated: false,
          isOutbound: true,
        },
      });
    } catch (err) {
      // The message went out and its webhook echo stored the row first. That's a
      // success: reporting a failure here could get a lead sent twice by hand.
      if ((err as { code?: string }).code !== "P2002") throw err;
      const stored = await prisma.whatsappMessage.findUnique({
        where: { waMessageId: messageId },
        select: { id: true },
      });
      return { ok: true, messageId: stored?.id ?? messageId, groupName: group.name };
    }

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

/**
 * System/engine send: post a message to a project's WhatsApp group with no API
 * key — attributed to the agency, no per-key rate limit (callers keep volume
 * naturally low, e.g. one digest per client per run). Provider-gated to whapi,
 * so it's a silent no-op in local/baileys dev.
 */
export async function sendSystemMessageToProject(params: {
  projectId: string;
  body: string;
  senderName?: string;
}): Promise<AgentSendResult> {
  const provider = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();
  if (provider !== "whapi") {
    return {
      ok: false,
      error: "Outbound is only available when WHATSAPP_PROVIDER=whapi",
      code: "WRONG_PROVIDER",
    };
  }
  const text = params.body.trim();
  if (text.length === 0) {
    return { ok: false, error: "Message body is empty", code: "BAD_BODY" };
  }
  const body = text.length > MAX_BODY ? text.slice(0, MAX_BODY) : text;

  // Digests, review alerts and reports all come through here. White-label
  // clients only get lead messages (sendAgencyLeadMessage) for now.
  if (!(await groupAllowsManualSend(params.projectId))) {
    return { ok: false, error: WHITE_LABEL_READ_ONLY, code: "WHITE_LABEL_BLOCKED" };
  }

  const group = await prisma.whatsappGroup.findUnique({
    where: { projectId: params.projectId },
  });
  if (!group) {
    return {
      ok: false,
      error: "Project has no WhatsApp group linked",
      code: "NO_GROUP",
    };
  }

  const conn = await prisma.whatsappConnection.findUnique({
    where: { id: "default" },
  });
  const senderName =
    params.senderName ?? process.env.AGENCY_NAME ?? houseBrandName();

  return deliverToGroup({
    group,
    body,
    senderName,
    senderPhone: conn?.phoneNumber ?? "",
  });
}

/**
 * A lead message to a white-label client's group: the one thing that goes out
 * there, from the agency's own number under its brand. Fails rather than falling
 * back to our number when the agency's connection is missing or broken.
 */
export async function sendAgencyLeadMessage(params: {
  projectId: string;
  body: string;
}): Promise<AgentSendResult> {
  const agency = await getAgencyForProject(params.projectId);
  if (agency.kind !== "WHITE_LABEL") {
    return { ok: false, error: "This project isn't white label", code: "NOT_WHITE_LABEL" };
  }
  const text = params.body.trim();
  if (text.length === 0) {
    return { ok: false, error: "Message body is empty", code: "BAD_BODY" };
  }
  const group = await prisma.whatsappGroup.findUnique({
    where: { projectId: params.projectId },
  });
  if (!group) {
    return { ok: false, error: "Project has no WhatsApp group linked", code: "NO_GROUP" };
  }
  const connection = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId: agency.id, service: "WHATSAPP" } },
    select: { label: true },
  });
  return deliverToGroup({
    group,
    body: text.slice(0, MAX_BODY),
    senderName: agency.brandName,
    senderPhone: connection?.label ?? "",
  });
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
