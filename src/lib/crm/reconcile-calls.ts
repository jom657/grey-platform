// Call-log reconciliation: HighLevel API → magnet DB.
//
// HighLevel doesn't expose calls as a top-level resource — they live as
// individual messages inside a conversation. To rebuild the
// `ghl_calls_all_subaccounts` table we have to:
//
//   1. /conversations/search?locationId=X&lastMessageType=TYPE_CALL
//        → list conversations whose most-recent activity was a call
//   2. For each conversation: /conversations/{id}/messages
//        → walk the message history
//   3. Filter messages where the type indicates a call event
//   4. Upsert into ghl_calls_all_subaccounts ON CONFLICT (conversation_id,
//      message_id) DO NOTHING (the natural dedup key the magnet table
//      already enforces via `unique_message_convo_id`).
//
// This is more expensive than forms — typically 2-5 API calls per
// conversation — so we narrow the search via `lastMessageType` first.
// Missing edge case: conversations where a call happened mid-thread
// (not the last message) won't surface. Worth flagging — webhook
// ingestion (Phase 2) catches every event in real time so this gap is
// only an issue for the initial backfill.

import { crmFetchJson } from "./client";
import { magnetExecute } from "@/lib/magnet/db";

/**
 * Conversation row returned by `/conversations/search`. We only model
 * fields we use; HighLevel returns 30+ fields per row.
 */
type GhlConversationSummary = {
  id: string;
  locationId?: string;
  contactId?: string;
  contactName?: string;
  fullName?: string;
  phone?: string;
  /** Last message metadata — drives whether we walk this conversation. */
  lastMessageType?: string;
  lastMessageDate?: string;
};

type ConversationsSearchResponse = {
  conversations?: GhlConversationSummary[];
  total?: number;
};

/**
 * Single message row inside a conversation. Call-specific fields
 * (`callDuration`, `callStatus`, `direction`) are present only when
 * the message represents a phone call.
 */
type GhlConversationMessage = {
  id: string;
  conversationId?: string;
  locationId?: string;
  contactId?: string;
  /** Numeric type code OR a string label depending on API version.
   *  HighLevel has been migrating from numeric `type` to string
   *  `messageType` — we look at both. */
  type?: number | string;
  messageType?: string;
  direction?: string;
  /** ISO timestamp. We map to event_time. */
  dateAdded?: string;
  /** Phone-call-specific fields. */
  callDuration?: number; // seconds
  callStatus?: string;
  /** Phone metadata. */
  from?: string;
  to?: string;
  contactName?: string;
  contactPhone?: string;
};

type MessagesResponse = {
  messages?: { messages?: GhlConversationMessage[]; nextPage?: boolean };
  /** Older shape returns the array directly. */
  results?: GhlConversationMessage[];
};

export type CallReconcileResult = {
  locationId: string;
  locationName: string | null;
  /** Conversations inspected (had a call as the last message). */
  conversationsInspected: number;
  /** Call messages collected across all those conversations. */
  callsFetched: number;
  /** Rows actually inserted (excludes ON CONFLICT skips). */
  inserted: number;
  /** Non-throwing failures so the outer loop can keep going. */
  error: string | null;
};

const CALL_TYPE_TOKENS = new Set([
  "TYPE_CALL",
  "TYPE_PHONE_CALL",
  "TYPE_VOICEMAIL", // count voicemails as calls — they share the same DB shape
  "1", // legacy numeric token for TYPE_CALL
]);

function isCallMessage(m: GhlConversationMessage): boolean {
  if (m.callDuration != null || m.callStatus != null) return true;
  const token = String(m.messageType ?? m.type ?? "").toUpperCase();
  return CALL_TYPE_TOKENS.has(token);
}

/**
 * Reconciles call records for ONE location across the supplied window.
 *
 * `daysBack` controls how far back we search conversations. Default 30
 * days — same window as forms so the two are consistent. Daily cron
 * passes 2 for incremental top-up.
 */
export async function reconcileCallsForLocation(args: {
  locationId: string;
  locationName?: string | null;
  daysBack?: number;
}): Promise<CallReconcileResult> {
  const { locationId, locationName = null } = args;
  const daysBack = args.daysBack ?? 30;
  const sinceDate = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);

  try {
    const conversations = await searchCallConversations({
      locationId,
      sinceDate,
    });

    let callsFetched = 0;
    let inserted = 0;

    for (const conv of conversations) {
      const messages = await fetchMessagesForConversation(
        locationId,
        conv.id
      );
      // Filter once at the top so we don't INSERT-then-DO-NOTHING on
      // hundreds of non-call messages. Saves both API rate budget
      // (already spent) and magnet DB write churn.
      const calls = messages.filter(isCallMessage);
      callsFetched += calls.length;

      for (const msg of calls) {
        const n = await upsertCall(msg, conv, locationId);
        inserted += n;
      }
    }

    return {
      locationId,
      locationName,
      conversationsInspected: conversations.length,
      callsFetched,
      inserted,
      error: null,
    };
  } catch (err) {
    return {
      locationId,
      locationName,
      conversationsInspected: 0,
      callsFetched: 0,
      inserted: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Bulk-reconcile every Location row. Sequential — HighLevel's rate
 * limits aren't documented but observed-aggressive parallelism gets
 * 429'd. One result per location for the admin UI summary.
 */
export async function reconcileCallsForAllLocations(args: {
  daysBack?: number;
} = {}): Promise<CallReconcileResult[]> {
  const { default: prisma } = await import("@/lib/prisma");
  const { getCancelledGhlLocationIds } = await import("@/lib/client-status");
  const [rowsAll, cancelled] = await Promise.all([
    prisma.ghlLocation.findMany({
      where: { userType: "Location" },
      select: { locationId: true, name: true },
      orderBy: { name: "asc" },
    }),
    getCancelledGhlLocationIds(),
  ]);
  // Cancelled-client lockdown: skip locations belonging to cancelled clients.
  const rows = rowsAll.filter((r) => !cancelled.has(r.locationId));

  const results: CallReconcileResult[] = [];
  for (const row of rows) {
    results.push(
      await reconcileCallsForLocation({
        locationId: row.locationId,
        locationName: row.name,
        daysBack: args.daysBack,
      })
    );
  }
  return results;
}

// ─── Internals ───────────────────────────────────────────────────────────

/** Walks `/conversations/search` paginated until exhausted. We pre-filter
 *  on `lastMessageType=TYPE_CALL` to avoid pulling SMS/email/IG threads
 *  that never had a phone call.
 *
 *  Hard cap at MAX_PAGES * PAGE_LIMIT — beyond that, the daily cron will
 *  catch the rest. Backfilling 5000+ conversations in a single
 *  synchronous server action timing out is worse than ingesting
 *  incrementally. Phase 2 (webhooks) replaces this loop entirely. */
async function searchCallConversations(args: {
  locationId: string;
  sinceDate: Date;
}): Promise<GhlConversationSummary[]> {
  const PAGE_LIMIT = 100;
  // Reduced from 50 → 5 (500 conversations max per location). Most
  // locations have far fewer call-conversations; the cap protects us
  // from agency-style locations where the same number aggregates calls
  // for many sub-businesses.
  const MAX_PAGES = 5;

  const all: GhlConversationSummary[] = [];

  // HighLevel uses `startAfterDate` (ms epoch) for time filtering on the
  // search endpoint, not startAt/endAt. Documented inconsistency vs.
  // /forms/submissions — we adapt per endpoint rather than fighting it.
  const startAfterMs = args.sinceDate.getTime();

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = new URL(
      "/conversations/search",
      "https://services.leadconnectorhq.com"
    );
    url.searchParams.set("locationId", args.locationId);
    url.searchParams.set("limit", String(PAGE_LIMIT));
    url.searchParams.set("page", String(page));
    url.searchParams.set("lastMessageType", "TYPE_CALL");
    url.searchParams.set("startAfterDate", String(startAfterMs));
    url.searchParams.set("sortBy", "last_message_date");
    url.searchParams.set("sort", "desc");

    const json = await crmFetchJson<ConversationsSearchResponse>(
      args.locationId,
      `${url.pathname}${url.search}`
    );
    const batch = json.conversations ?? [];
    all.push(...batch);
    if (batch.length < PAGE_LIMIT) break;
  }

  return all;
}

/** Fetches every message in a conversation. Older API responses nest
 *  under `messages.messages`; newer responses sometimes return a flat
 *  `results` array. We accept either. */
async function fetchMessagesForConversation(
  locationId: string,
  conversationId: string
): Promise<GhlConversationMessage[]> {
  const url = new URL(
    `/conversations/${conversationId}/messages`,
    "https://services.leadconnectorhq.com"
  );
  url.searchParams.set("limit", "100");

  const json = await crmFetchJson<MessagesResponse>(
    locationId,
    `${url.pathname}${url.search}`
  );

  // Try both response shapes — HighLevel's been migrating field names.
  return json.messages?.messages ?? json.results ?? [];
}

/** Maps a call message → magnet row + inserts on conflict-skip.
 *  Returns 1 when a new row was added, 0 otherwise.
 *
 *  The magnet table's `duration` column is a Postgres `interval`. We
 *  convert seconds → an ISO 8601 duration string Postgres accepts
 *  natively (`PT45S` for 45 seconds). Null when GHL didn't report a
 *  duration (e.g., missed calls). */
async function upsertCall(
  msg: GhlConversationMessage,
  conv: GhlConversationSummary,
  fallbackLocationId: string
): Promise<number> {
  const eventTime = msg.dateAdded ?? null;
  const duration =
    msg.callDuration != null && msg.callDuration > 0
      ? `PT${Math.round(msg.callDuration)}S`
      : null;

  const contactName = msg.contactName ?? conv.contactName ?? conv.fullName ?? null;
  const contactPhone = msg.contactPhone ?? conv.phone ?? null;

  const result = await magnetExecute(
    `INSERT INTO ghl_calls_all_subaccounts (
       event_time, contact_name, contact_phone, number_name, number_phone,
       direction, call_status, duration, from_number, to_number,
       message_id, location_id, conversation_id, contact_id
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::interval, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (conversation_id, message_id) DO NOTHING`,
    [
      eventTime,
      contactName,
      contactPhone,
      null, // number_name — not exposed on message payload; left for webhooks
      null, // number_phone — same
      msg.direction ?? null,
      msg.callStatus ?? null,
      duration,
      msg.from ?? null,
      msg.to ?? null,
      msg.id,
      msg.locationId ?? conv.locationId ?? fallbackLocationId,
      msg.conversationId ?? conv.id,
      msg.contactId ?? conv.contactId ?? null,
    ]
  );
  return result.rowCount ?? 0;
}
