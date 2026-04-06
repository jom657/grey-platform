import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  type WASocket,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import pino from "pino";
import path from "path";
import fs from "fs";
import prisma from "@/lib/prisma";
import { broadcastQR, broadcastConnected } from "./broadcaster";

const AUTH_DIR = path.join(process.cwd(), ".whatsapp-auth");

// Prevent duplicate sockets during Next.js HMR
const g = globalThis as typeof globalThis & {
  _waSocket: WASocket | null;
  _waConnecting: boolean;
};
if (g._waSocket === undefined) g._waSocket = null;
if (g._waConnecting === undefined) g._waConnecting = false;

async function upsertConnection(
  status: "DISCONNECTED" | "QR_PENDING" | "CONNECTED",
  phoneNumber?: string | null
) {
  await prisma.whatsappConnection.upsert({
    where: { id: "default" },
    create: { id: "default", status, phoneNumber: phoneNumber ?? null },
    update: { status, ...(phoneNumber !== undefined ? { phoneNumber } : {}) },
  });
}

export async function connect() {
  if (g._waConnecting || g._waSocket) return;
  g._waConnecting = true;

  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: "silent" }),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
    });

    g._waSocket = sock;
    g._waConnecting = false;

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        await upsertConnection("QR_PENDING");
        await broadcastQR(qr);
      }

      if (connection === "open") {
        const phone = sock.user?.id?.split(":")[0] ?? null;
        await upsertConnection("CONNECTED", phone);
        if (phone) broadcastConnected(phone);
      }

      if (connection === "close") {
        const code = (lastDisconnect?.error as Boom)?.output?.statusCode;
        const loggedOut = code === DisconnectReason.loggedOut;
        g._waSocket = null;
        await upsertConnection("DISCONNECTED", null);
        if (!loggedOut) {
          // Reconnect after 3 s unless explicitly logged out
          setTimeout(() => connect(), 3000);
        }
      }
    });

    // Message handler registered after import to avoid circular dep
    const { handleIncomingMessages } = await import("./message-handler");
    sock.ev.on("messages.upsert", handleIncomingMessages);
    console.log("[WhatsApp] messages.upsert handler registered");
  } catch (err) {
    g._waConnecting = false;
    console.error("[WhatsApp] connect() error:", err);
  }
}

export async function disconnect() {
  try {
    await g._waSocket?.logout();
  } catch {}
  g._waSocket = null;
  await upsertConnection("DISCONNECTED", null);
}

export function getSocket(): WASocket | null {
  return g._waSocket;
}

export async function getStatus() {
  const row = await prisma.whatsappConnection.findUnique({ where: { id: "default" } });
  return row ?? { id: "default", status: "DISCONNECTED" as const, phoneNumber: null };
}

/** Call once on server start — reconnects if credentials already exist */
export async function autoConnect() {
  if (g._waSocket) return; // already connected

  // If auth credentials exist on disk, always reconnect regardless of DB status.
  // The DB status is set to DISCONNECTED on every socket close (including Railway
  // restarts), so we can't rely on it to know whether the user intentionally
  // logged out. The presence of credentials on disk is the reliable signal.
  const hasCredentials =
    fs.existsSync(AUTH_DIR) && fs.readdirSync(AUTH_DIR).length > 0;

  if (hasCredentials) {
    console.log("[WhatsApp] Credentials found — auto-connecting...");
    await connect();
    return;
  }

  // No credentials on disk — only connect if DB status says we should
  const row = await prisma.whatsappConnection
    .findUnique({ where: { id: "default" } })
    .catch(() => null);
  if (row && row.status !== "DISCONNECTED") {
    await connect();
  }
}
