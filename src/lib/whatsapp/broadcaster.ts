import QRCode from "qrcode";

type SSEController = ReadableStreamDefaultController<Uint8Array>;
const enc = new TextEncoder();

// ── QR SSE clients (admin waiting for QR) ──────────────────────────────────
const qrClients = new Set<SSEController>();

export function subscribeQR(ctrl: SSEController) {
  qrClients.add(ctrl);
}

export function unsubscribeQR(ctrl: SSEController) {
  qrClients.delete(ctrl);
}

export async function broadcastQR(rawQR: string) {
  const dataUrl = await QRCode.toDataURL(rawQR, { width: 256, margin: 1 });
  const payload = enc.encode(`data: ${JSON.stringify({ qr: dataUrl })}\n\n`);
  for (const ctrl of [...qrClients]) {
    try {
      ctrl.enqueue(payload);
    } catch {
      qrClients.delete(ctrl);
    }
  }
}

export function broadcastConnected(phoneNumber: string) {
  const payload = enc.encode(
    `data: ${JSON.stringify({ connected: true, phoneNumber })}\n\n`
  );
  for (const ctrl of [...qrClients]) {
    try {
      ctrl.enqueue(payload);
    } catch {
      // already stale — removal handled below
    }
  }
  qrClients.clear();
}

// ── Feed SSE clients (per-project message feed) ────────────────────────────
type FeedSink = { enqueue: (chunk: Uint8Array) => void };
// Kept on globalThis: the production build loads this module once for pages and their actions (a message
// sent from the chat panel) and once for API routes and background work (the feed itself).
const g = globalThis as typeof globalThis & { __whatsappFeeds?: Map<string, Set<FeedSink>> };
const feedClients = (g.__whatsappFeeds ??= new Map<string, Set<FeedSink>>());

export function subscribeFeed(projectId: string, ctrl: FeedSink) {
  if (!feedClients.has(projectId)) feedClients.set(projectId, new Set());
  feedClients.get(projectId)!.add(ctrl);
}

export function unsubscribeFeed(projectId: string, ctrl: FeedSink) {
  const clients = feedClients.get(projectId);
  if (!clients) return;
  clients.delete(ctrl);
  if (clients.size === 0) feedClients.delete(projectId);
}

export function broadcastMessage(
  projectId: string,
  message: {
    id: string;
    senderName: string;
    content: string;
    timestamp: string;
    isTaskCreated: boolean;
    isOutbound?: boolean;
    taskId?: string | null;
    mediaType?: string | null;
    mediaUrl?: string | null;
    mediaMimeType?: string | null;
    mediaFilename?: string | null;
  }
) {
  const clients = feedClients.get(projectId);
  if (!clients?.size) return;
  const payload = enc.encode(`data: ${JSON.stringify(message)}\n\n`);
  for (const ctrl of [...clients]) {
    try {
      ctrl.enqueue(payload);
    } catch {
      clients.delete(ctrl);
    }
  }
}
