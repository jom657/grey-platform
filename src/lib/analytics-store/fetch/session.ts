// One fetchDay's calls: every request takes a token from the bucket of its API ×
// the login's credentialKey (rate-limit.ts), a 429 backs off with jitter and
// retries, and a 401 retries once on a refreshed login, then marks the login
// BROKEN (login.ts). The refreshed login is kept for the rest of the day's calls.
import { MetaError } from "@/lib/meta/errors";
import { CallrailApiError } from "@/lib/callrail/client";
import { markFetchLoginBroken, refreshFetchLogin } from "./login";
import { rateLimiter as defaultLimiter, type FetchApi, type RateLimiter } from "./rate-limit";
import { FetchHttpError, type FetchLogin, type SourceRow } from "./types";

const MAX_RATE_RETRIES = 3;

export function isAuthFailure(err: unknown): boolean {
  if (err instanceof FetchHttpError || err instanceof CallrailApiError) return err.status === 401;
  if (err instanceof MetaError) return err.kind === "AUTH";
  return false;
}

export function isRateLimited(err: unknown): boolean {
  if (err instanceof FetchHttpError || err instanceof CallrailApiError) return err.status === 429;
  if (err instanceof MetaError) return err.kind === "LIMIT";
  return false;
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
      await this.limiter.acquire(api, this.login.credentialKey);
      try {
        return await fn(this.login);
      } catch (err) {
        if (isAuthFailure(err)) {
          if (authRetried) throw await markFetchLoginBroken(this.source, this.login);
          authRetried = true;
          this.login = await refreshFetchLogin(this.source, this.login);
          continue;
        }
        if (isRateLimited(err) && attempt < MAX_RATE_RETRIES) {
          this.limiter.penalize(api, this.login.credentialKey, this.limiter.backoffMs(attempt));
          continue;
        }
        throw err;
      }
    }
  }
}
