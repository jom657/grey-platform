// Every Google property an agency's logins can see (spec: Add clients matcher input).
// Logins walked: the agency's CONNECTED reporting logins (all four services), its
// per-service GBP and Ads AgencyConnections (their own service), and the grey
// platform account (all four; unfiltered here, the matcher narrows it for agency
// users). Tokens come from the one resolver (resolveLogin, pinned to the step),
// so refresh and BROKEN marking are unchanged. Reads only.
import {
  ClientLoginError,
  resolveLogin,
  resolvedLoginFrom,
  type LoginTarget,
  type ResolvedLogin,
  type WalkedLogin,
} from "@/lib/platform/client-login";
import { AgencyConnectionError } from "@/lib/agencies/connections";
import { PlatformConnectionError } from "@/lib/platform/connections";
import { normalizeExternalId } from "@/lib/platform/data-source-ids";
import { adsCustomers, gaProperties, gbpLocations, gscSites } from "@/lib/platform/visible-properties";
import { createLimiter } from "@/lib/platform/limit";
import { listReportingLogins } from "./reporting-logins";
import type { ServiceKey } from "./board";

export type LoginRef =
  | { kind: "reporting"; loginId: string }
  | { kind: "agency_service"; service: "GOOGLE_GBP" | "GOOGLE_ADS" }
  | { kind: "grey" };

export type FoundProperty = {
  service: ServiceKey;
  externalId: string;
  label: string;
  website: string | null;
  via: LoginRef;
  viaLabel: string;
};

type ListError = { via: LoginRef; viaLabel: string; message: string };

const ALL_SERVICES: ServiceKey[] = ["GOOGLE_GBP", "GOOGLE_ADS", "GOOGLE_GA", "GOOGLE_GSC"];
const PER_LOGIN_CAP = 4;
const SERVICE_NOUN: Record<ServiceKey, string> = {
  GOOGLE_GBP: "Business Profile",
  GOOGLE_ADS: "Google Ads",
  GOOGLE_GA: "Google Analytics",
  GOOGLE_GSC: "Search Console",
};

async function fetchService(login: ResolvedLogin, service: ServiceKey, limit: Limit) {
  // Every HTTP call of one login goes through the same limiter, so the cap of 4 holds across services and GA streams.
  if (service === "GOOGLE_GBP") return limit(() => gbpLocations(login));
  if (service === "GOOGLE_ADS") return (await limit(() => adsCustomers(login))).map((p) => ({ ...p, website: null }));
  if (service === "GOOGLE_GA") return (await gaProperties(login, true, limit)).map((p) => ({ ...p, website: p.website ?? null }));
  return (await limit(() => gscSites(login))).map((p) => ({ ...p, website: null }));
}

type Limit = ReturnType<typeof createLimiter>;

/** One login's properties across its services: failures per service go to errors, nothing throws. */
async function listForLogin(
  loginFor: (service: ServiceKey) => ResolvedLogin,
  services: ServiceKey[],
  via: LoginRef,
  viaLabel: string,
): Promise<{ properties: FoundProperty[]; errors: ListError[] }> {
  const limit = createLimiter(PER_LOGIN_CAP);
  const results = await Promise.allSettled(services.map((s) => fetchService(loginFor(s), s, limit)));
  const properties: FoundProperty[] = [];
  const errors: ListError[] = [];
  results.forEach((r, i) => {
    const service = services[i];
    if (r.status === "rejected") {
      const reason = r.reason instanceof Error ? r.reason.message : "Request failed";
      errors.push({ via, viaLabel, message: `${SERVICE_NOUN[service]}: ${reason}` });
      return;
    }
    const seen = new Set<string>();
    for (const item of r.value) {
      const externalId = normalizeExternalId(service, item.id);
      if (!externalId || seen.has(externalId)) continue;
      seen.add(externalId);
      properties.push({ service, externalId, label: item.label, website: item.website, via, viaLabel });
    }
  });
  return { properties, errors };
}

const notConnected = (err: unknown) =>
  (err instanceof ClientLoginError && err.code === "not_connected") ||
  (err instanceof PlatformConnectionError && err.reason === "not connected");

/** Resolve a pinned step; null = not connected (skip silently), else throws to the caller's error handling. */
async function resolveStep(target: LoginTarget): Promise<WalkedLogin | null> {
  try {
    return await resolveLogin(target);
  } catch (err) {
    if (notConnected(err)) return null;
    if (err instanceof AgencyConnectionError) throw new Error("This login needs to be reconnected");
    if (err instanceof ClientLoginError && err.code === "broken") throw new Error("This login needs to be reconnected");
    throw err;
  }
}

export async function listAgencyProperties(agencyId: string): Promise<{ properties: FoundProperty[]; errors: ListError[] }> {
  const properties: FoundProperty[] = [];
  const errors: ListError[] = [];
  const jobs: Promise<void>[] = [];

  const run = (via: LoginRef, viaLabel: string, services: ServiceKey[], resolve: () => Promise<WalkedLogin | null>) =>
    jobs.push(
      (async () => {
        try {
          const walked = await resolve();
          if (!walked) return;
          // Built per service: Ads carries the platform developer token, the others don't.
          const r = await listForLogin((svc) => resolvedLoginFrom(walked, svc), services, via, viaLabel);
          properties.push(...r.properties);
          errors.push(...r.errors);
        } catch (err) {
          errors.push({ via, viaLabel, message: err instanceof Error ? err.message : "Request failed" });
        }
      })(),
    );

  for (const l of await listReportingLogins(agencyId)) {
    const via: LoginRef = { kind: "reporting", loginId: l.id };
    if (l.status !== "CONNECTED") {
      errors.push({ via, viaLabel: l.accountEmail, message: "This login needs to be reconnected" });
      continue;
    }
    // Any service works for the walk: a reporting login is one grant for all four.
    run(via, l.accountEmail, ALL_SERVICES, () => resolveStep({ service: "GOOGLE_GBP", agencyId, agencyLoginId: l.id }));
  }

  for (const service of ["GOOGLE_GBP", "GOOGLE_ADS"] as const) {
    const label = service === "GOOGLE_GBP" ? "Agency Business Profile login" : "Agency Ads login";
    run({ kind: "agency_service", service }, label, [service], () => resolveStep({ service, agencyId, pinned: "AGENCY" }));
  }

  // The grey account covers each service through its own row (Ads needs the grey manager), so resolve per service.
  jobs.push(
    (async () => {
      const via: LoginRef = { kind: "grey" };
      const viaLabel = "Platform account";
      const results = await Promise.all(
        ALL_SERVICES.map(async (service) => {
          try {
            const walked = await resolveStep({ service, agencyId, pinned: "GREY" });
            return walked ? await listForLogin((svc) => resolvedLoginFrom(walked, svc), [service], via, viaLabel) : null;
          } catch (err) {
            return { properties: [], errors: [{ via, viaLabel, message: err instanceof Error ? err.message : "Request failed" }] };
          }
        }),
      );
      for (const r of results) {
        if (!r) continue;
        properties.push(...r.properties);
        errors.push(...r.errors);
      }
    })(),
  );

  await Promise.all(jobs);
  return { properties, errors };
}
