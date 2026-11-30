import prisma from "@/lib/prisma";
import { assertOutboundAllowed } from "@/lib/platform/outbound";
import { decryptKey } from "@/lib/agents/security/crypto";
import type { WhatsappProvider, WhatsappConnectionStatus } from "./types";

const WHAPI_BASE_URL = process.env.WHAPI_BASE_URL ?? "https://gate.whapi.cloud";

interface InternalClient {
  sendTextToGroup(input: {
    groupJid: string;
    body: string;
    mentions?: string[];
  }): Promise<{ messageId: string }>;
  getGroups(): Promise<Array<{ jid: string; name: string }>>;
  getGroupParticipants(
    groupJid: string
  ): Promise<Array<{ jid: string; name: string; phone: string }>>;
  sendMediaToGroup(input: {
    groupJid: string;
    kind: "image" | "document";
    mimeType: string;
    filename: string;
    bytes: Buffer;
    caption?: string;
    mentions?: string[];
  }): Promise<{ messageId: string }>;
  sendReaction(input: {
    groupJid: string;
    messageId: string;
    emoji: string;
  }): Promise<void>;
  getConnectionStatus(): Promise<WhatsappConnectionStatus>;
  getPairingQr(): Promise<{ qrPng: string } | null>;
  disconnect(): Promise<void>;
}

async function loadToken(): Promise<string> {
  const fromEnv = process.env.WHAPI_API_TOKEN;
  if (fromEnv) return fromEnv;

  const row = await prisma.whatsappConnection.findUnique({ where: { id: "default" } });
  if (!row?.whapiTokenEnc) {
    throw new Error(
      "Whapi API token is not configured. Set it via /admin/whatsapp or the WHAPI_API_TOKEN env var."
    );
  }
  return decryptKey(row.whapiTokenEnc);
}

async function whapiFetch<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const url = `${WHAPI_BASE_URL}${path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Whapi ${path} → ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json() as Promise<T>;
}

async function buildClient(tokenOverride?: string): Promise<InternalClient> {
  const token = tokenOverride ?? (await loadToken());

  return {
    async sendTextToGroup({ groupJid, body, mentions }) {
      assertOutboundAllowed("whatsapp", groupJid);
      // Whapi expects mentions as full JIDs (`<phone>@s.whatsapp.net`).
      const mentionJids = (mentions ?? [])
        .map((m) => m.replace(/^@/, "").trim())
        .filter(Boolean)
        .map((p) => (p.includes("@") ? p : `${p}@s.whatsapp.net`));

      const payload: Record<string, unknown> = { to: groupJid, body };
      if (mentionJids.length > 0) payload.mentions = mentionJids;

      const res = await whapiFetch<{ message?: { id?: string } }>(
        token,
        "/messages/text",
        {
          method: "POST",
          body: JSON.stringify(payload),
        }
      );
      const id = res.message?.id;
      if (!id) throw new Error("Whapi send returned no message id");
      return { messageId: id };
    },

    async getGroups() {
      const res = await whapiFetch<{ groups?: Array<{ id: string; name?: string; subject?: string }> }>(
        token,
        "/groups?count=200"
      );
      return (res.groups ?? []).map((g) => ({
        jid: g.id,
        name: g.name ?? g.subject ?? "Untitled",
      }));
    },

    async getGroupParticipants(groupJid: string) {
      try {
        const res = await whapiFetch<{
          participants?: Array<{
            id?: string;
            jid?: string;
            name?: string;
            contact?: { name?: string; pushname?: string };
            phone?: string;
          }>;
        }>(token, `/groups/${encodeURIComponent(groupJid)}`);
        const participants = res.participants ?? [];
        return participants
          .map((p) => {
            const jid = p.jid ?? p.id ?? "";
            const phone = (p.phone ?? jid.split("@")[0] ?? "").trim();
            const name =
              p.name ??
              p.contact?.name ??
              p.contact?.pushname ??
              phone ??
              "Unknown";
            return { jid, phone, name };
          })
          .filter((p) => p.phone);
      } catch {
        return [];
      }
    },

    async sendMediaToGroup({ groupJid, kind, mimeType, filename, bytes, caption, mentions }) {
      assertOutboundAllowed("whatsapp", groupJid);
      // Whapi accepts `media` as a data URI `data:<mime>;base64,<b64>` OR
      // as a fetched URL. We send base64 since the file came up from the
      // browser and is already in memory.
      const base64 = bytes.toString("base64");
      const dataUri = `data:${mimeType};base64,${base64}`;

      const mentionJids = (mentions ?? [])
        .map((m) => m.replace(/^@/, "").trim())
        .filter(Boolean)
        .map((p) => (p.includes("@") ? p : `${p}@s.whatsapp.net`));

      const payload: Record<string, unknown> = {
        to: groupJid,
        media: dataUri,
      };
      if (caption) payload.caption = caption;
      if (filename) payload.filename = filename;
      if (mimeType) payload.mime_type = mimeType;
      if (mentionJids.length > 0) payload.mentions = mentionJids;

      const endpoint =
        kind === "image" ? "/messages/image" : "/messages/document";

      const res = await whapiFetch<{ message?: { id?: string } }>(
        token,
        endpoint,
        {
          method: "POST",
          body: JSON.stringify(payload),
        }
      );
      const id = res.message?.id;
      if (!id) throw new Error(`Whapi ${endpoint} returned no message id`);
      return { messageId: id };
    },

    async sendReaction({ groupJid, messageId, emoji }) {
      assertOutboundAllowed("whatsapp", groupJid);
      // Whapi's reaction endpoint: PUT /messages/{message_id}/reaction
      // with body `{ emoji, to }`. If a different path is expected on
      // this tier (e.g. POST /messages/reactions), adjust here.
      await whapiFetch(token, `/messages/${encodeURIComponent(messageId)}/reaction`, {
        method: "PUT",
        body: JSON.stringify({ emoji, to: groupJid }),
      });
    },

    async getConnectionStatus() {
      try {
        const res = await whapiFetch<{ status?: string }>(token, "/health");
        const raw = (res.status ?? "").toLowerCase();
        if (raw === "ready" || raw === "authenticated" || raw === "connected") return "CONNECTED";
        if (raw === "qr" || raw === "starting") return "QR_PENDING";
        return "DISCONNECTED";
      } catch {
        return "DISCONNECTED";
      }
    },

    async getPairingQr() {
      try {
        // Whapi's QR endpoint returns a base64 image. The exact path is
        // /users/login per docs; confirm at implementation time.
        const res = await whapiFetch<{ qr?: string; base64?: string }>(token, "/users/login");
        const qr = res.qr ?? res.base64;
        return qr ? { qrPng: qr } : null;
      } catch {
        return null;
      }
    },

    async disconnect() {
      await whapiFetch(token, "/users/logout", { method: "POST" });
    },
  };
}

/**
 * One page of a chat's message history, oldest first. Whapi-only (Baileys
 * has no history API); used by the reconcile to recover missed webhooks.
 */
export async function listWhapiChatMessages<T>(
  chatId: string,
  opts: { timeFrom: number; offset: number; count: number },
  tokenOverride?: string
): Promise<T[]> {
  const token = tokenOverride ?? (await loadToken());
  const qs = new URLSearchParams({
    time_from: String(opts.timeFrom),
    offset: String(opts.offset),
    count: String(opts.count),
    sort: "asc",
  });
  const res = await whapiFetch<{ messages?: T[] }>(
    token,
    `/messages/list/${encodeURIComponent(chatId)}?${qs}`
  );
  return res.messages ?? [];
}

/**
 * Does this token reach a Whapi channel? Used before saving an agency's number.
 * The phone is best-effort: an unpaired channel has none yet.
 */
export async function checkWhapiToken(
  token: string
): Promise<{ ok: true; phone: string | null } | { ok: false; error: string }> {
  try {
    const res = await whapiFetch<{ user?: { id?: string } }>(token, "/health");
    const phone = res.user?.id?.split("@")[0] ?? null;
    return { ok: true, phone };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Whapi check failed" };
  }
}

/** With no token, the house number. With one, that agency's number. */
export async function createWhapiProvider(token?: string): Promise<WhatsappProvider> {
  const client = await buildClient(token);
  return client;
}

// Exposed only for tests — do not import outside __tests__
export const __testHelpers = {
  makeClient: buildClient,
};
