// Shared helpers for the fetcher tests: recorded API responses (hand-written
// from the documented shapes, no client data) and a fetch mock that answers by
// URL. No test here calls a real API.
import { readFileSync } from "fs";
import { join } from "path";
import type { ResolvedLogin } from "@/lib/platform/client-login";
import type { SourceKind, SourceRow } from "../types";

export function fixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(join(__dirname, "fixtures", `${name}.json`), "utf8")) as T;
}

export function source(kind: SourceKind, externalId: string, extra: Partial<SourceRow> = {}): SourceRow {
  return {
    sourceId: 101,
    clientAccountId: "c_a",
    agencyId: "agency_a",
    kind,
    externalId,
    timeZone: null,
    currency: "USD",
    active: true,
    linkStatus: null,
    ...extra,
  };
}

/** A resolved Google login carrying only an access token (what resolveClientLogin returns). */
export function googleLogin(token: string, credentialKey = "GREY:pc1", extra: Partial<ResolvedLogin> = {}): ResolvedLogin {
  return { kind: "GREY", auth: { credentials: { access_token: token } } as never, credentialKey, ...extra };
}

export type Route = { match: (url: string, body: unknown) => boolean; status?: number; json?: unknown; text?: string };

export interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** Install a fetch mock answering from `routes` (first match wins, in order; `once` routes are used up). */
export function mockFetch(routes: (Route & { once?: boolean })[]): FetchCall[] {
  const calls: FetchCall[] = [];
  const left = [...routes];
  global.fetch = jest.fn(async (input: unknown, init: RequestInit = {}) => {
    const url = String(input);
    const body = typeof init.body === "string" ? safeJson(init.body) : undefined;
    calls.push({ url, method: init.method ?? "GET", headers: (init.headers ?? {}) as Record<string, string>, body });
    const i = left.findIndex((r) => r.match(url, body));
    if (i < 0) throw new Error(`unexpected fetch ${url}`);
    const r = left[i];
    if (r.once) left.splice(i, 1);
    const status = r.status ?? 200;
    const text = r.text ?? JSON.stringify(r.json ?? {});
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(),
      json: async () => JSON.parse(text),
      text: async () => text,
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return calls;
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
