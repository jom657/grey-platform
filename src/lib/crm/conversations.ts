// HighLevel conversations (Messages inbox) lib layer.
//
// Surfaces the three operations the Messages sub-tab needs:
//   - listConversations     paginated list, newest first
//   - getMessages           thread view for one conversation
//   - sendMessage           post a new message (SMS / email / IG / FB)
//
// All functions accept a `locationId` so the same module powers both
// per-project use (one location) and admin use (any location). Errors
// propagate — the action layer decides whether to surface or swallow.

import { crmFetchJson } from "./client";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

/** What the conversation-list panel renders per row. We project just
 *  the fields the UI uses; HighLevel returns ~30 fields per row but
 *  most are noise. */
export type ConversationListItem = {
  id: string;
  contactId?: string;
  /** Best-available display name (full name → first/last fallback → phone). */
  contactName: string;
  contactPhone: string | null;
  contactEmail: string | null;
  /** "TYPE_SMS" / "TYPE_EMAIL" / "TYPE_CALL" / etc. Used to render a
   *  channel icon on each row. */
  lastMessageType: string | null;
  lastMessageBody: string | null;
  /** ISO timestamp of the last message. Drives the timestamp column. */
  lastMessageAt: string | null;
  unreadCount: number;
};

/** One message inside a thread. Channel-specific fields are folded in
 *  per type — body is always present for text; attachments for media;
 *  callDuration only for calls. */
export type ThreadMessage = {
  id: string;
  direction: "inbound" | "outbound" | null;
  type: string | null;
  body: string | null;
  dateAdded: string | null;
  attachments: string[];
  /** Phone-call enrichment. */
  callDuration: number | null;
  callStatus: string | null;
};

/** Channels we can send on. HighLevel uses "Type_<X>" tokens; we expose
 *  a friendlier enum at the action boundary. */
export type SendChannel = "SMS" | "Email" | "WhatsApp" | "IG" | "FB" | "Live_Chat";

// ─── Raw response shapes ─────────────────────────────────────────────

type RawConversation = {
  id: string;
  contactId?: string;
  fullName?: string;
  contactName?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  email?: string;
  lastMessageBody?: string;
  lastMessageType?: string;
  lastMessageDate?: string;
  /** Some payloads use `dateUpdated` instead. */
  dateUpdated?: string;
  unreadCount?: number;
};

type ConversationsSearchResponse = {
  conversations?: RawConversation[];
  total?: number;
};

type RawMessage = {
  id: string;
  direction?: string;
  type?: number | string;
  messageType?: string;
  body?: string;
  dateAdded?: string;
  attachments?: string[];
  callDuration?: number;
  callStatus?: string;
};

type MessagesResponse = {
  messages?: { messages?: RawMessage[]; nextPage?: boolean };
  results?: RawMessage[];
};

// ─── Public API ──────────────────────────────────────────────────────

/**
 * Lists conversations for a location, newest first by last-message date.
 *
 * `cursor` is the integer page number (HighLevel uses 1-based pagination
 * for this endpoint). We accept a string at the action boundary and
 * coerce here so callers don't have to.
 */
export async function listConversations(args: {
  locationId: string;
  cursor?: string;
  limit?: number;
  /** Optional substring match on contact name / message body. */
  query?: string;
}): Promise<{ items: ConversationListItem[]; nextCursor: string | null }> {
  const limit = args.limit ?? 25;
  const page = args.cursor ? Math.max(1, parseInt(args.cursor, 10) || 1) : 1;

  const url = new URL(
    "/conversations/search",
    "https://services.leadconnectorhq.com"
  );
  url.searchParams.set("locationId", args.locationId);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("page", String(page));
  url.searchParams.set("sortBy", "last_message_date");
  url.searchParams.set("sort", "desc");
  if (args.query?.trim()) url.searchParams.set("query", args.query.trim());

  const json = await crmFetchJson<ConversationsSearchResponse>(
    args.locationId,
    `${url.pathname}${url.search}`
  );

  const items: ConversationListItem[] = (json.conversations ?? []).map((c) => ({
    id: c.id,
    contactId: c.contactId,
    contactName: bestName(c),
    contactPhone: c.phone ?? null,
    contactEmail: c.email ?? null,
    lastMessageType: c.lastMessageType ?? null,
    lastMessageBody: c.lastMessageBody ?? null,
    lastMessageAt: c.lastMessageDate ?? c.dateUpdated ?? null,
    unreadCount: c.unreadCount ?? 0,
  }));

  // Page-style pagination — we return the next page number when the
  // current page filled to the limit. Avoids us having to call a
  // separate count endpoint.
  const nextCursor = items.length >= limit ? String(page + 1) : null;

  return { items, nextCursor };
}

/** Fetches a thread's messages. Returns oldest → newest so the UI can
 *  render directly without re-sorting. */
export async function getMessages(args: {
  locationId: string;
  conversationId: string;
  limit?: number;
}): Promise<ThreadMessage[]> {
  const url = new URL(
    `/conversations/${args.conversationId}/messages`,
    "https://services.leadconnectorhq.com"
  );
  url.searchParams.set("limit", String(args.limit ?? 100));

  const json = await crmFetchJson<MessagesResponse>(
    args.locationId,
    `${url.pathname}${url.search}`
  );
  const raw = json.messages?.messages ?? json.results ?? [];

  // HighLevel returns newest-first by default. Reverse so the UI can
  // append the latest message at the bottom of the thread.
  const sorted = [...raw].sort((a, b) => {
    const da = a.dateAdded ? Date.parse(a.dateAdded) : 0;
    const db = b.dateAdded ? Date.parse(b.dateAdded) : 0;
    return da - db;
  });

  return sorted.map((m) => ({
    id: m.id,
    direction: normalizeDirection(m.direction),
    type: String(m.messageType ?? m.type ?? "").toUpperCase() || null,
    body: m.body ?? null,
    dateAdded: m.dateAdded ?? null,
    attachments: m.attachments ?? [],
    callDuration: m.callDuration ?? null,
    callStatus: m.callStatus ?? null,
  }));
}

/** Sends a message into an existing conversation. Channel maps onto
 *  HighLevel's `type` field. For SMS the `phone` recipient is implied
 *  by the conversation; for Email we accept an optional subject. */
export async function sendMessage(args: {
  locationId: string;
  conversationId: string;
  contactId: string;
  channel: SendChannel;
  body: string;
  /** Email-only — ignored on other channels. */
  subject?: string;
}): Promise<{ messageId: string }> {
  assertOutboundAllowed("crm", args.contactId);
  // HighLevel's send endpoint accepts a single payload with a `type`
  // field. We translate our friendlier enum to their token form.
  const typeToken: Record<SendChannel, string> = {
    SMS: "SMS",
    Email: "Email",
    WhatsApp: "WhatsApp",
    IG: "IG",
    FB: "FB",
    Live_Chat: "Live_Chat",
  };

  const payload: Record<string, unknown> = {
    type: typeToken[args.channel],
    conversationId: args.conversationId,
    contactId: args.contactId,
    message: args.body,
  };
  if (args.channel === "Email" && args.subject) {
    payload.subject = args.subject;
  }

  const json = await crmFetchJson<{ messageId?: string; id?: string }>(
    args.locationId,
    "/conversations/messages",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );

  return { messageId: json.messageId ?? json.id ?? "" };
}

// ─── Internals ───────────────────────────────────────────────────────

function bestName(c: RawConversation): string {
  if (c.fullName?.trim()) return c.fullName.trim();
  if (c.contactName?.trim()) return c.contactName.trim();
  const composed = [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
  if (composed) return composed;
  return c.phone || c.email || "Unknown contact";
}

function normalizeDirection(d: string | undefined): "inbound" | "outbound" | null {
  if (!d) return null;
  const lower = d.toLowerCase();
  if (lower === "inbound" || lower === "in") return "inbound";
  if (lower === "outbound" || lower === "out") return "outbound";
  return null;
}
