// HighLevel webhook receiver.
//
// Contract with GHL:
//   1. Verify HMAC signature against GHL_WEBHOOK_SECRET. On mismatch
//      → 401. (GHL stops retrying after 4xx, which is what we want
//      for forged requests.)
//   2. Persist the raw payload to GhlWebhookEvent for forensics +
//      replay.
//   3. Acknowledge with 200 IMMEDIATELY. GHL retries on non-2xx,
//      so we don't want to block on processing.
//   4. Enqueue the event for async processing (BullMQ). If Redis is
//      unavailable, fall back to inline processing — same pattern
//      the agents pipeline uses.
//
// The route is intentionally chatty in dev (console.log per event) so
// you can tail `npm run dev` and see real-time activity. Tone this
// down once the integration's verified in prod.

import { createHash } from "crypto";
import { type NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { crmWebhookQueue } from "@/lib/crm/queue";
import { verifyWebhookSignature } from "@/lib/crm/webhooks/verify";
import { dispatchWebhookEvent } from "@/lib/crm/webhooks/dispatch";

/** Subset of the payload we read at the route level. Handlers see the
 *  full object; we just need a few fields up front for dedup + indexing. */
type WebhookEnvelope = {
  /** Some events carry an `id` or `webhookId`; we accept either. */
  id?: string;
  webhookId?: string;
  /** Event-type token e.g. "FormSubmitted", "InboundMessage". */
  type?: string;
  eventType?: string;
  /** Sub-account this event belongs to (often present, sometimes nested). */
  locationId?: string;
};

export async function POST(req: NextRequest) {
  // CRITICAL: read the body as text, not JSON. HMAC verification
  // requires the raw bytes — once `req.json()` runs it's gone, and the
  // signature won't match the re-serialized JSON (key ordering,
  // whitespace, etc. all differ).
  const rawBody = await req.text();

  // ── 1. Verify ─────────────────────────────────────────────────
  const valid = verifyWebhookSignature(rawBody, req.headers);
  if (!valid) {
    console.warn("[crm-webhook] signature verification FAILED");
    return new NextResponse("Unauthorized", { status: 401 });
  }

  // ── 2. Parse ──────────────────────────────────────────────────
  let payload: WebhookEnvelope & Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as WebhookEnvelope &
      Record<string, unknown>;
  } catch {
    return new NextResponse("Invalid JSON", { status: 400 });
  }

  const eventType = payload.eventType ?? payload.type ?? "Unknown";
  const locationId = payload.locationId ?? null;

  // Dedup key. Prefer GHL's own id if present; fall back to a content
  // hash so re-fires from broken-network retries don't double-insert
  // the same audit row.
  const webhookId =
    payload.webhookId ??
    payload.id ??
    `${eventType}:${createHash("sha256").update(rawBody).digest("hex").slice(0, 32)}`;

  // ── 3. Persist (audit log) ───────────────────────────────────
  // Use upsert keyed on webhookId so HighLevel retries don't create
  // duplicate rows. The `id` we want for the queue job is the one
  // upsert returns either way.
  let event;
  try {
    event = await prisma.ghlWebhookEvent.upsert({
      where: { webhookId },
      create: {
        webhookId,
        eventType,
        locationId,
        payload: payload as object,
      },
      update: {
        // No-op on duplicate. Updating attempts/payload would mask the
        // original receivedAt timestamp — we want forensic accuracy.
        // Empty data is fine for an upsert that just needs to return
        // the existing row.
      },
    });
  } catch (err) {
    console.error("[crm-webhook] failed to persist event:", err);
    // Return 500 so GHL retries the delivery — losing the audit row
    // is worse than telling HighLevel to try again in a few seconds.
    return new NextResponse("Persist failed", { status: 500 });
  }

  // ── 4. Enqueue (with inline fallback) ───────────────────────
  // BullMQ's add() throws when Redis is unreachable. We catch + run
  // the dispatcher synchronously so a Redis outage doesn't drop
  // events on the floor.
  let enqueued = false;
  try {
    await crmWebhookQueue.add(
      "process",
      { eventId: event.id },
      // jobId so a duplicate redelivery doesn't re-enqueue the same
      // event. Combined with the upsert above, this gives end-to-end
      // idempotency.
      { jobId: event.id }
    );
    enqueued = true;
  } catch (err) {
    console.warn(
      "[crm-webhook] enqueue failed; processing inline:",
      (err as Error).message
    );
    // Don't await — let the dispatch run after the response is sent.
    // Wrapping in a void promise so unhandled rejection logs still
    // surface.
    void dispatchWebhookEvent(event.id).catch((dispatchErr) =>
      console.error("[crm-webhook] inline dispatch failed:", dispatchErr)
    );
  }

  // Always ACK 200 unless we couldn't even persist. Per HighLevel's
  // docs, anything in the 2xx range marks the event as delivered.
  return NextResponse.json({
    ok: true,
    eventId: event.id,
    enqueued,
    duplicate: event.attempts > 0,
  });
}
