import { getSocket } from "../connection";
import prisma from "@/lib/prisma";
import { assertOutboundAllowed } from "@/lib/platform/outbound";
import type { WhatsappProvider, WhatsappConnectionStatus } from "./types";

/**
 * Baileys-backed implementation. Reads / drives the in-process WhatsApp
 * Web socket that lives in `connection.ts`. This file holds the
 * abstraction shim only — the existing connect()/restart logic stays
 * where it is to avoid disrupting prod cutover paths.
 *
 * sendTextToGroup is intentionally not implemented: v1 ships outbound
 * via Whapi only. Calling it throws so misuse fails loudly.
 */
export const baileysProvider: WhatsappProvider = {
  async sendTextToGroup() {
    throw new Error(
      "Outbound sending via Baileys is not implemented. Connect the agency's WhatsApp number (Whapi) instead."
    );
  },

  async getGroups() {
    const sock = getSocket();
    if (!sock) return [];
    const groups = await sock.groupFetchAllParticipating();
    return Object.values(groups).map((g) => ({ jid: g.id, name: g.subject ?? "Untitled" }));
  },

  async getGroupParticipants(groupJid: string) {
    const sock = getSocket();
    if (!sock) return [];
    try {
      const meta = await sock.groupMetadata(groupJid);
      return meta.participants.map((p) => {
        const jid = p.id;
        const phone = jid.split("@")[0] ?? "";
        return { jid, phone, name: phone };
      });
    } catch {
      return [];
    }
  },

  async sendMediaToGroup() {
    throw new Error(
      "Outbound media via Baileys is not implemented. Connect the agency's WhatsApp number (Whapi) instead."
    );
  },

  async sendReaction({ groupJid, messageId, emoji }) {
    assertOutboundAllowed("whatsapp", groupJid);
    const sock = getSocket();
    if (!sock) {
      throw new Error("Baileys socket is not connected");
    }
    await sock.sendMessage(groupJid, {
      react: { text: emoji, key: { remoteJid: groupJid, id: messageId, fromMe: false } },
    });
  },

  async getConnectionStatus(): Promise<WhatsappConnectionStatus> {
    const row = await prisma.whatsappConnection.findUnique({ where: { id: "default" } });
    return (row?.status ?? "DISCONNECTED") as WhatsappConnectionStatus;
  },

  async getPairingQr() {
    // Baileys streams the QR via SSE on /api/whatsapp/qr — there is no
    // synchronous PNG endpoint. The admin UI keeps using SSE for Baileys.
    return null;
  },

  async disconnect() {
    const sock = getSocket();
    if (sock) await sock.logout();
  },
};
