import { NextResponse } from "next/server";
import type { z } from "zod";

// Response helpers for /api/muse/v1. Every response is uncacheable, typed
// JSON, and never readable cross-origin (no CORS headers are ever set).

export const MUSE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export class MuseError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "MuseError";
  }
}

/** Validate a write body; a failure becomes a 400 naming the first bad field. */
export function parseMuseBody<S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> {
  const r = schema.safeParse(body);
  if (!r.success) {
    const issue = r.error.issues[0];
    const where = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
    throw new MuseError(400, "bad_request", `${where}${issue?.message ?? "Invalid body"}`);
  }
  return r.data;
}

export function museJson(body: unknown, status = 200, extra: Record<string, string> = {}): NextResponse {
  return NextResponse.json(body, { status, headers: { ...MUSE_HEADERS, ...extra } });
}

export function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export function museError(
  status: number,
  code: string,
  message: string,
  extra: Record<string, string> = {}
): NextResponse {
  return museJson(errorBody(code, message), status, extra);
}

export function clientIp(req: Request): string | null {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim().slice(0, 64) || null;
  return req.headers.get("x-real-ip")?.slice(0, 64) ?? null;
}
