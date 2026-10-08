import type { NextResponse } from "next/server";
import { authenticateMuse, type MuseContext } from "./auth";
import { findIdempotentReplay, writeMuseAudit } from "./audit";
import { clientIp, errorBody, MuseError, museJson } from "./http";
import { checkMuseRateLimit, type MuseRateKind } from "./rate-limit";
import { MAX_BODY_BYTES } from "./schemas";

// One wrapper for every authenticated Muse route:
//   auth (key → project) → per-project rate limit → idempotent replay (writes)
//   → body size + JSON parse (writes) → handler → audit row + safe headers.
// Handlers return a plain JSON-able value or throw MuseError.

type RouteParams = Record<string, string>;

export type MuseHandlerArgs<P extends RouteParams> = {
  ctx: MuseContext;
  req: Request;
  params: P;
  body: unknown;
};

type Handler<P extends RouteParams> = (args: MuseHandlerArgs<P>) => Promise<unknown>;

const IDEMPOTENCY_MAX = 100;

export function withMuse<P extends RouteParams = RouteParams>(kind: MuseRateKind, handler: Handler<P>) {
  return async (req: Request, routeCtx: { params: Promise<P> }): Promise<NextResponse> => {
    const started = Date.now();
    const ip = clientIp(req);
    const path = new URL(req.url).pathname;
    let ctx: MuseContext | null = null;
    let idempotencyKey: string | null = null;

    const finish = (status: number, body: unknown, extra: Record<string, string> = {}, store = false) => {
      void writeMuseAudit({
        keyId: ctx?.keyId ?? null,
        projectId: ctx?.projectId ?? null,
        method: req.method,
        path,
        status,
        ip,
        durationMs: Date.now() - started,
        idempotencyKey: store ? idempotencyKey : null,
        responseBody: store && idempotencyKey ? JSON.stringify(body) : null,
      });
      return museJson(body, status, extra);
    };

    try {
      ctx = await authenticateMuse(req, ip);
      if (!ctx) return finish(401, errorBody("unauthorized", "Missing, invalid, revoked or expired key"));

      const limit = await checkMuseRateLimit(ctx.projectId, kind);
      if (!limit.ok) {
        return finish(429, errorBody("rate_limited", "Too many requests, slow down"), {
          "Retry-After": String(limit.retryAfterSec),
        });
      }

      let body: unknown = undefined;
      if (kind === "write") {
        const rawKey = req.headers.get("idempotency-key")?.trim() || null;
        if (rawKey && rawKey.length > IDEMPOTENCY_MAX) {
          return finish(400, errorBody("bad_request", "Idempotency-Key is too long"));
        }
        idempotencyKey = rawKey;
        if (idempotencyKey) {
          const replay = await findIdempotentReplay(ctx.keyId, idempotencyKey);
          if (replay) return finish(replay.status, replay.body, { "Idempotent-Replayed": "true" });
        }

        const declared = Number(req.headers.get("content-length") ?? "0");
        if (declared > MAX_BODY_BYTES) return finish(413, errorBody("too_large", "Body is larger than 16 KB"));
        const text = await req.text();
        if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
          return finish(413, errorBody("too_large", "Body is larger than 16 KB"));
        }
        try {
          body = text ? JSON.parse(text) : {};
        } catch {
          return finish(400, errorBody("bad_request", "Body must be JSON"));
        }
      }

      const params = await routeCtx.params;
      const result = await handler({ ctx, req, params, body });
      return finish(200, result, {}, kind === "write");
    } catch (e) {
      if (e instanceof MuseError) return finish(e.status, errorBody(e.code, e.message));
      console.error("[muse] handler error:", e);
      return finish(500, errorBody("server_error", "Something went wrong"));
    }
  };
}
