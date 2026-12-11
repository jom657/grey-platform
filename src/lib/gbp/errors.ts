// A non-2xx answer from a Business Profile API call, with the status and Google's full error body
// (the message keeps the old 200-character excerpt). Google's reason is read with the one shared
// parser, googleErrorReason (preflight R10). The body never holds a token.
import { googleErrorReason } from "@/lib/analytics-store/fetch/types";

const REASON_MAX = 200;

export class GbpHttpError extends Error {
  readonly status: number;
  readonly body: string;
  constructor(method: string, status: number, body: string) {
    super(`GBP ${method} ${status}: ${body.slice(0, 200)}`);
    this.name = "GbpHttpError";
    this.status = status;
    this.body = body;
  }
}

/** The HTTP status of a Business Profile API refusal, or null for any other error. */
export function gbpErrorStatus(err: unknown): number | null {
  return err instanceof GbpHttpError ? err.status : null;
}

/** Google's own reason for a Business Profile API refusal (cut to 200 characters), or null. */
export function gbpErrorReason(err: unknown): string | null {
  if (!(err instanceof GbpHttpError) || !err.body) return null;
  return googleErrorReason(err.body)?.slice(0, REASON_MAX) ?? null;
}
