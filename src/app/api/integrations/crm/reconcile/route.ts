// Streamed reconciliation endpoint.
//
// Why this is a Route Handler and not a server action: server actions
// can only return a single value at the end. For bulk reconciliation
// across 100+ sub-accounts that takes minutes, the admin needs to see
// per-location progress in real time. Streaming Server-Sent Events
// over fetch gives us that without WebSockets or polling.
//
// Wire format: each line is `data: <json>\n\n` where the JSON is one
// of the event types below. The client uses `response.body.getReader()`
// + a TextDecoder to parse incrementally.

import type { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { reconcileFormsForLocation } from "@/lib/crm/reconcile-forms";
import { reconcileCallsForLocation } from "@/lib/crm/reconcile-calls";

/** Streamed event vocabulary. Keep this union narrow so the client can
 *  exhaustively switch on `type`. */
type StreamEvent =
  | { type: "start"; total: number }
  | {
      type: "progress";
      /** Zero-based index into the location list (drives progress bar). */
      index: number;
      locationId: string;
      name: string | null;
      /** `processing` fires before the work, `done` fires after. */
      phase: "processing" | "done";
      formsInserted?: number;
      callsInserted?: number;
      error?: string | null;
    }
  | {
      type: "complete";
      totalFormsInserted: number;
      totalCallsInserted: number;
      failureCount: number;
    };

export async function POST(req: NextRequest) {
  // ── Auth gate ─────────────────────────────────────────────────
  // Standard SSE responses can't carry a JSON error body in a
  // meaningful way after the stream has started, so we authenticate
  // upfront and return a normal 401/403 if it fails.
  const session = await auth();
  if (!session?.user) {
    return new Response("Unauthorized", { status: 401 });
  }
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER") {
    return new Response("Forbidden", { status: 403 });
  }

  // ── Parse input ───────────────────────────────────────────────
  let body: { daysBack?: number } = {};
  try {
    body = (await req.json()) as { daysBack?: number };
  } catch {
    // No body / malformed → defaults are fine.
  }
  const daysBack = body.daysBack ?? 30;

  // ── Build the stream ──────────────────────────────────────────
  const locations = await prisma.ghlLocation.findMany({
    where: { userType: "Location" },
    select: { locationId: true, name: true },
    orderBy: { name: "asc" },
  });

  const encoder = new TextEncoder();
  let totalFormsInserted = 0;
  let totalCallsInserted = 0;
  let failureCount = 0;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: StreamEvent) => {
        // SSE wire format: lines beginning with "data: " followed by a
        // blank line. Multiple events stack with the blank-line
        // separator.
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
        );
      };

      send({ type: "start", total: locations.length });

      // Sequential per-location loop — same logic as before but each
      // iteration emits two events: a `processing` so the UI can
      // highlight the active row, and a `done` once that location's
      // forms + calls have been reconciled.
      for (let i = 0; i < locations.length; i += 1) {
        const loc = locations[i];

        send({
          type: "progress",
          index: i,
          locationId: loc.locationId,
          name: loc.name,
          phase: "processing",
        });

        // Each per-location reconcile returns a non-throwing result —
        // an outer try/catch would mask individual failures.
        const forms = await reconcileFormsForLocation({
          locationId: loc.locationId,
          locationName: loc.name,
          daysBack,
        });
        const calls = await reconcileCallsForLocation({
          locationId: loc.locationId,
          locationName: loc.name,
          daysBack,
        });

        totalFormsInserted += forms.inserted;
        totalCallsInserted += calls.inserted;
        const error = forms.error ?? calls.error ?? null;
        if (error) failureCount += 1;

        send({
          type: "progress",
          index: i,
          locationId: loc.locationId,
          name: loc.name,
          phase: "done",
          formsInserted: forms.inserted,
          callsInserted: calls.inserted,
          error,
        });
      }

      send({
        type: "complete",
        totalFormsInserted,
        totalCallsInserted,
        failureCount,
      });

      controller.close();
    },
    // Best-effort cancellation when the client disconnects (browser tab
    // closed, navigation, abort). Doesn't actually cancel in-flight
    // HighLevel calls — that'd require threading the AbortController
    // all the way through — but at least stops emitting events into
    // a broken socket.
    cancel() {
      // no-op
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Standard SSE-friendly headers so proxies don't buffer.
      "X-Accel-Buffering": "no",
    },
  });
}
