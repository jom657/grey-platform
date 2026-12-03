// One fetchDay's calls: every request takes a token from the bucket of its API ×
// the login's credentialKey (rate-limit.ts), a 429 backs off with jitter and
// retries, and a 401 retries once on a refreshed login, then marks the login
// BROKEN when it is the client's own login, or fails only this source when the
// login is shared (grey, agency) (login.ts). A non-quota 403 fails only this
// source at once. The refreshed login is kept for the rest of the window's calls.
import { MetaError } from "@/lib/meta/errors";
import { CallrailApiError } from "@/lib/callrail/client";
import { markFetchLoginBroken, refreshFetchLogin } from "./login";
import { rateLimiter as defaultLimiter, type FetchApi, type RateLimiter } from "./rate-limit";
import { FetchHttpError, SourceAccessError, type FetchLogin, type SourceRow } from "./types";

const MAX_RATE_RETRIES = 3;

export function isAuthFailure(err: unknown): boolean {
  if (err instanceof FetchHttpError || err instanceof CallrailApiError) return err.status === 401;
  if (err instanceof MetaError) return err.kind === "AUTH";
  return false;
}

/** Google reports some per-user rate limits as 403 (rateLimitExceeded, userRateLimitExceeded, quota). */
const RATE_403 = /rateLimitExceeded|userRateLimitExceeded|RATE_LIMIT_EXCEEDED|RESOURCE_EXHAUSTED|quota/i;

/** A non-quota 403: this property isn't readable with this login (not the login's fault). */
export function isAccessDenied(err: unknown): boolean {
  return err instanceof FetchHttpError && err.status === 403 && !RATE_403.test(err.message);
}

export function isRateLimited(err: unknown): boolean {
  if (err instanceof FetchHttpError && err.status === 403) return RATE_403.test(err.message);
  if (err instanceof FetchHttpError || err instanceof CallrailApiError) return err.status === 429;
  if (err instanceof MetaError) return err.kind === "LIMIT";
  return false;
}

/**
 * The Business Profile Performance quota is per Google Cloud project (300/min
 * across every login), so GBP calls share one bucket; the other APIs limit per
 * user/credential (Phase C review M-10).
 */
export function bucketKey(api: FetchApi, credentialKey: string): string {
  return api === "gbp" ? "project" : credentialKey;
}

export class FetchSession {
  constructor(
    public readonly source: SourceRow,
    public login: FetchLogin,
    private readonly limiter: RateLimiter = defaultLimiter,
  ) {}

  /** Run one API call with this session's login. */
  async call<T>(api: FetchApi, fn: (login: FetchLogin) => Promise<T>): Promise<T> {
    let authRetried = false;
    for (let attempt = 0; ; attempt++) {
      await this.limiter.acquire(api, bucketKey(api, this.login.credentialKey));
      try {
        return await fn(this.login);
      } catch (err) {
        // One client's property refused: fail only this source (Phase C review I-4).
        if (isAccessDenied(err)) throw new SourceAccessError(this.source.kind, (err as Error).message);
        if (isAuthFailure(err)) {
          if (authRetried) throw await markFetchLoginBroken(this.source, this.login);
          authRetried = true;
          this.login = await refreshFetchLogin(this.source, this.login);
          continue;
        }
        if (isRateLimited(err) && attempt < MAX_RATE_RETRIES) {
          this.limiter.penalize(api, bucketKey(api, this.login.credentialKey), this.limiter.backoffMs(attempt));
          continue;
        }
        throw err;
      }
    }
  }
}
