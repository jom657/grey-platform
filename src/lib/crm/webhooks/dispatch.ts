// Webhook event dispatcher.
//
// One row at a time: re-read the GhlWebhookEvent from Postgres, switch
// on event type, run the type-specific handler, stamp `processedAt`.
// Errors get written to `processError` + bump `attempts` so the next
// retry has context.
//
// Handlers live in `./handlers/*.ts`; this file is just the switch +
// retry/observability scaffolding around them.

import prisma from "@/lib/prisma";
import { handleFormSubmitted } from "./handlers/form-submitted";

/** Event types we know how to handle. Tokens match HighLevel's
 *  documented payload field exactly (case-sensitive). */
const KNOWN_EVENT_TYPES = new Set([
  "FormSubmitted",
  "InboundMessage",
  "OutboundMessage",
  "AppointmentCreate",
  "AppointmentUpdate",
  "AppointmentDelete",
  "ContactCreate",
  "ContactUpdate",
  "ContactDelete",
  "OpportunityCreate",
  "OpportunityStageUpdate",
]);

/**
 * Processes a single webhook event by its DB id. Idempotent — calling
 * twice on the same row is safe (the row's `processedAt` check skips
 * already-handled events).
 */
export async function dispatchWebhookEvent(eventId: string): Promise<void> {
  const event = await prisma.ghlWebhookEvent.findUnique({
    where: { id: eventId },
  });
  if (!event) {
    console.warn(`[crm-webhook] event ${eventId} not found in DB`);
    return;
  }
  if (event.processedAt) {
    // Already handled — common with manual replays. No-op.
    return;
  }

  await prisma.ghlWebhookEvent.update({
    where: { id: eventId },
    data: { attempts: { increment: 1 } },
  });

  try {
    await runHandler(event.eventType, event.payload, event.locationId);
    await prisma.ghlWebhookEvent.update({
      where: { id: eventId },
      data: { processedAt: new Date(), processError: null },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.ghlWebhookEvent.update({
      where: { id: eventId },
      data: { processError: message },
    });
    // Re-throw so BullMQ marks the job as failed and schedules a
    // retry via the queue's backoff policy.
    throw err;
  }
}

/**
 * Switch on event type to the right handler. Unknown event types are
 * NOT a fatal error — HighLevel ships new event types periodically
 * and we'd rather store them as audit-log rows than 500.
 */
async function runHandler(
  eventType: string,
  payload: unknown,
  locationId: string | null
): Promise<void> {
  if (!KNOWN_EVENT_TYPES.has(eventType)) {
    // Persist + drop. The audit row still exists; we just don't act
    // on it. When we add support for a new event type, the next
    // arrival of the same type will be picked up.
    return;
  }

  switch (eventType) {
    case "FormSubmitted":
      await handleFormSubmitted(payload, locationId);
      return;

    // Message + appointment events are persisted to the audit log (the
    // outer route already wrote the row). Phase 3b/4b will tap that
    // log via SSE to push live updates into the UI. Until then, we
    // just no-op so the event marks processed without action.
    case "InboundMessage":
    case "OutboundMessage":
    case "AppointmentCreate":
    case "AppointmentUpdate":
    case "AppointmentDelete":
    case "ContactCreate":
    case "ContactUpdate":
    case "ContactDelete":
    case "OpportunityCreate":
    case "OpportunityStageUpdate":
      return;
  }
}
