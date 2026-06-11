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

  // Client-disconnect signal: when the browser tab closes or the user
  // navigates away mid-run, Next.js aborts `req.signal`. We check this
  // between locations so an orphaned tab doesn't keep churning through
  // all 100 sub-accounts in the background.
  const clientAbort = req.signal;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // Track open state so the heartbeat doesn't keep firing after the
      // stream has been closed (or an enqueue threw because the client
      // disconnected). `closed` flips true in exactly one place — at the
      // bottom of `start()` — and any heartbeat tick that races past
      // close becomes a no-op.
      let closed = false;

      const send = (event: StreamEvent) => {
        if (closed) return;
        // SSE wire format: lines beginning with "data: " followed by a
        // blank line. Multiple events stack with the blank-line
        // separator.
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
          );
        } catch {
          // controller already closed (client disconnected mid-write).
          closed = true;
        }
      };

      // ── Heartbeat ───────────────────────────────────────────────
      // Without this, a single fat sub-account (thousands of form
      // submissions to paginate through, or hundreds of conversations
      // to walk) goes minutes between `processing` and `done` events.
      // Cloudflare / Railway / Node keep-alive all drop idle HTTP
      // connections after ~100s of silence, which surfaces to the user
      // as the dreaded "network error" mid-run.
      //
      // SSE comment lines (lines starting with `:`) are valid wire
      // bytes the client parser already ignores — perfect for keeping
      // the socket warm without polluting the event stream.
      const HEARTBEAT_MS = 15_000;
      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          closed = true;
          clearInterval(heartbeat);
        }
      }, HEARTBEAT_MS);

      // Wire client-abort to a flag we can check inside the loop. We
      // intentionally don't `controller.close()` here — the `cancel()`
      // callback on the stream handles that path. We just stop the
      // forward progress so we don't waste API calls + DB writes on
      // a connection nobody's listening to.
      const onAbort = () => {
        closed = true;
      };
      clientAbort.addEventListener("abort", onAbort);

      try {
        send({ type: "start", total: locations.length });

        // Sequential per-location loop — same logic as before but each
        // iteration emits two events: a `processing` so the UI can
        // highlight the active row, and a `done` once that location's
        // forms + calls have been reconciled.
        for (let i = 0; i < locations.length; i += 1) {
          if (closed) break;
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
      } finally {
        closed = true;
        clearInterval(heartbeat);
        clientAbort.removeEventListener("abort", onAbort);
        try {
          controller.close();
        } catch {
          // already closed by client cancel — fine.
        }
      }
    },
    // Best-effort cancellation when the client disconnects (browser tab
    // closed, navigation, abort). The `closed` flag inside start() is
    // what actually stops the loop; this callback just exists so Node
    // doesn't warn about an unhandled stream cancel.
    cancel() {
      // no-op — loop checks req.signal directly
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
