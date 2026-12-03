// Rate limits for the analytics fetchers (analytics store design §6): one token
// bucket per API × credentialKey, not per client. Every client on the platform
// grey account fetches as the same Google user (credentialKey GREY:<row id>), so
// they all draw from one bucket; an agency's own login has its own. GA4 is also
// limited per property, from the propertyQuota each runReport returns
// (returnPropertyQuota). In process: the single Railway instance assumption holds
// (CLAUDE.md), so nothing is shared through Redis.

export type FetchApi = "gsc" | "ga4" | "ads" | "gbp" | "callrail" | "meta" | "ghl";

export interface Rate {
  /** Sustained requests per second. */
  perSecond: number;
  /** Requests allowed at once after an idle spell. */
  burst: number;
}

/**
 * Below each API's published per-user limit, leaving room for the app's own
 * calls on the same login (GBP posts, LSA replies, pickers):
 * - Search Console: 1,200 queries/min per user → 10/s.
 * - GA4 Data API: token-based per property (below); 10 concurrent per property.
 * - Google Ads: the developer token's daily operations are the real cap
 *   (lsa/ads-api.ts pauses on that 429); 2/s per login keeps bursts small.
 * - Business Profile Performance: 300 queries/min per project → 4/s.
 * - CallRail: 1,000 requests/hour per key → 0.25/s.
 * - Meta Marketing API: per ad account score; 2/s per user token.
 * - HighLevel: 100 requests / 10 s per location → 5/s.
 */
export const API_RATES: Record<FetchApi, Rate> = {
  gsc: { perSecond: 10, burst: 10 },
  ga4: { perSecond: 5, burst: 5 },
  ads: { perSecond: 2, burst: 4 },
  gbp: { perSecond: 4, burst: 4 },
  callrail: { perSecond: 0.25, burst: 5 },
  meta: { perSecond: 2, burst: 4 },
  ghl: { perSecond: 5, burst: 10 },
};

/** Per GA4 property, on top of the per-login bucket. */
export const GA4_PROPERTY_RATE: Rate = { perSecond: 2, burst: 5 };

/** Stop calling a property before its tokens run out (a GA4 report costs ~10 tokens). */
export const GA4_MIN_TOKENS = 100;

/** GA4's propertyQuota (Data API v1beta), the parts the limiter reads. */
export interface Ga4PropertyQuota {
  tokensPerDay?: { consumed?: number; remaining?: number };
  tokensPerHour?: { consumed?: number; remaining?: number };
  concurrentRequests?: { consumed?: number; remaining?: number };
  tokensPerProjectPerHour?: { consumed?: number; remaining?: number };
}

/** A GA4 property's tokens are (nearly) spent; nothing is called until retryAt. */
export class Ga4QuotaExhaustedError extends Error {
  constructor(
    public propertyId: string,
    public retryAt: Date,
    which: string,
  ) {
    super(`GA4 property ${propertyId}: ${which} quota nearly spent; retry after ${retryAt.toISOString()}`);
    this.name = "Ga4QuotaExhaustedError";
  }
}

interface Bucket {
  tokens: number;
  at: number;
  pausedUntil: number;
}

export interface LimiterOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  rates?: Partial<Record<FetchApi, Rate>>;
  random?: () => number;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class RateLimiter {
  private buckets = new Map<string, Bucket>();
  private ga4Blocked = new Map<string, { until: number; which: string }>();
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private rates: Record<FetchApi, Rate>;
  private random: () => number;

  constructor(opts: LimiterOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? realSleep;
    this.rates = { ...API_RATES, ...opts.rates };
    this.random = opts.random ?? Math.random;
  }

  /** The bucket a call draws from: the API and the account behind the login, never the client. */
  static bucketKey(api: FetchApi, credentialKey: string): string {
    return `${api}:${credentialKey}`;
  }

  /**
   * Waits for a token. Reservations: each caller takes its token at once (the
   * count may go negative) and sleeps for its place in line, so concurrent
   * callers on one bucket are spaced out in arrival order.
   */
  async acquire(api: FetchApi, credentialKey: string): Promise<void> {
    await this.take(RateLimiter.bucketKey(api, credentialKey), this.rates[api]);
  }

  /** The per-property GA4 bucket, plus the quota block from the last propertyQuota. */
  async acquireGa4Property(propertyId: string): Promise<void> {
    const blocked = this.ga4Blocked.get(propertyId);
    if (blocked && blocked.until > this.now()) {
      throw new Ga4QuotaExhaustedError(propertyId, new Date(blocked.until), blocked.which);
    }
    await this.take(`ga4-property:${propertyId}`, GA4_PROPERTY_RATE);
  }

  /** Read a runReport's propertyQuota: block the property when hourly or daily tokens are nearly gone. */
  noteGa4Quota(propertyId: string, quota: Ga4PropertyQuota | undefined | null): void {
    if (!quota) return;
    const now = this.now();
    const day = quota.tokensPerDay?.remaining;
    const hour = quota.tokensPerHour?.remaining;
    const project = quota.tokensPerProjectPerHour?.remaining;
    if (typeof day === "number" && day < GA4_MIN_TOKENS) {
      // Daily tokens reset at midnight Pacific; an hour's wait lets the worker retry later.
      this.ga4Blocked.set(propertyId, { until: nextHour(now) + 3_600_000, which: "daily" });
    } else if (typeof hour === "number" && hour < GA4_MIN_TOKENS) {
      this.ga4Blocked.set(propertyId, { until: nextHour(now), which: "hourly" });
    } else if (typeof project === "number" && project < GA4_MIN_TOKENS) {
      this.ga4Blocked.set(propertyId, { until: nextHour(now), which: "per-project hourly" });
    } else {
      this.ga4Blocked.delete(propertyId);
    }
  }

  /** After a 429: no calls on this bucket for `ms`. */
  penalize(api: FetchApi, credentialKey: string, ms: number): void {
    const b = this.bucket(RateLimiter.bucketKey(api, credentialKey), this.rates[api]);
    b.pausedUntil = Math.max(b.pausedUntil, this.now() + ms);
  }

  /** Exponential backoff with full jitter: attempt 0 → up to 1 s, 1 → 2 s, … capped at 60 s. */
  backoffMs(attempt: number): number {
    const cap = Math.min(60_000, 1000 * 2 ** attempt);
    return Math.round(cap / 2 + (this.random() * cap) / 2);
  }

  reset(): void {
    this.buckets.clear();
    this.ga4Blocked.clear();
  }

  private bucket(key: string, rate: Rate): Bucket {
    let b = this.buckets.get(key);
    if (!b) {
      b = { tokens: rate.burst, at: this.now(), pausedUntil: 0 };
      this.buckets.set(key, b);
    }
    return b;
  }

  private async take(key: string, rate: Rate): Promise<void> {
    const b = this.bucket(key, rate);
    const now = this.now();
    b.tokens = Math.min(rate.burst, b.tokens + ((now - b.at) / 1000) * rate.perSecond);
    b.at = now;
    b.tokens -= 1;
    const tokenWait = b.tokens >= 0 ? 0 : (-b.tokens / rate.perSecond) * 1000;
    const wait = Math.max(tokenWait, b.pausedUntil - now);
    if (wait > 0) await this.sleep(Math.ceil(wait));
  }
}

function nextHour(now: number): number {
  return Math.floor(now / 3_600_000) * 3_600_000 + 3_600_000;
}

// One limiter per process, on globalThis like the token caches (instrumentation
// and server actions can load separate copies of a module).
const g = globalThis as unknown as { analyticsFetchLimiter?: RateLimiter };
export const rateLimiter: RateLimiter = (g.analyticsFetchLimiter ??= new RateLimiter());
