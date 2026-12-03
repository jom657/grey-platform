// Which login a source is fetched with, and what happens when the API rejects it
// (analytics store design §6 "Failures"; parity spec §6.1, §6.4).
//
// - Every source needs `tool:analytics` on the client's agency (feature_off
//   otherwise), the house agency included: no exemption.
// - Google sources (GSC, GA4, Ads/LSA, GBP): resolveClientLogin, the one walk
//   (pinned → client's own → agency's own → grey; BROKEN stops). A GOOGLE_ADS id on
//   the grey Ads manager runs only once its link is ACTIVE (B3 review).
// - CallRail and Meta: the agency's own AgencyConnection (CALLRAIL `{ apiKey }`,
//   META `{ userToken }`); there is no grey account for them.
// - HighLevel: the location's own install (GhlLocation, src/lib/crm/client.ts).
//
// A 401 retries once after a refresh (a fresh Google token, a fresh read of the
// connection), like the B3 callers. A second 401 marks the client's own login
// BROKEN; on a shared login (grey, agency) it fails only this source
// (SourceAccessError; Phase C review I-4). No fallback to another login.
import prisma from "@/lib/prisma";
import { AgencyConnectionError, getConnectionSecrets, markConnectionBroken } from "@/lib/agencies/connections";
import {
  ClientLoginError,
  dropClientLoginToken,
  forgetClientLogin,
  resolveClientLogin,
  type LoginKind,
} from "@/lib/platform/client-login";
import {
  SourceAccessError,
  SourceLoginError,
  isGoogleKind,
  isGoogleLogin,
  type AgencyConnectionLogin,
  type FetchLogin,
  type SourceKind,
  type SourceRow,
} from "./types";

export const ANALYTICS_FEATURE = "tool:analytics";

const KINDS: readonly SourceKind[] = ["GOOGLE_GSC", "GOOGLE_GA", "GOOGLE_ADS", "GOOGLE_GBP", "FACEBOOK_ADS", "CALLRAIL", "GHL"];

/** The source with its client and agency, from the app tables. Null when the id is unknown. */
export async function loadSourceRow(sourceId: number): Promise<SourceRow | null> {
  const row = await prisma.clientDataSourceId.findUnique({
    where: { analyticsKey: sourceId },
    select: {
      analyticsKey: true,
      service: true,
      externalId: true,
      timeZone: true,
      currency: true,
      active: true,
      linkStatus: true,
      dataSource: { select: { clientAccountId: true, clientAccount: { select: { agencyId: true } } } },
    },
  });
  if (!row || !(KINDS as readonly string[]).includes(row.service)) return null;
  return {
    sourceId: row.analyticsKey,
    clientAccountId: row.dataSource.clientAccountId,
    agencyId: row.dataSource.clientAccount.agencyId,
    kind: row.service as SourceKind,
    externalId: row.externalId,
    timeZone: row.timeZone,
    currency: row.currency,
    active: row.active,
    linkStatus: row.linkStatus,
  };
}

function refuse(source: SourceRow, code: "not_connected" | "broken" | "feature_off", step: LoginKind | null = null): Error {
  return isGoogleKind(source.kind) ? new ClientLoginError(code, source.kind, step) : new SourceLoginError(code, source.kind);
}

/** The client's agency, read from the database (never from the caller). */
async function clientAgency(source: SourceRow) {
  const client = await prisma.clientAccount.findUnique({
    where: { id: source.clientAccountId },
    select: { agencyId: true, callrailAccountId: true, agency: { select: { kind: true, features: true } } },
  });
  if (!client) throw refuse(source, "not_connected");
  return client;
}

/** The login this source is fetched with. Throws ClientLoginError / SourceLoginError. */
export async function resolveFetchLogin(source: SourceRow): Promise<FetchLogin> {
  const client = await clientAgency(source);
  // Every agency needs the key, the house agency included (no exemption).
  if (!client.agency.features.includes(ANALYTICS_FEATURE)) throw refuse(source, "feature_off");

  if (isGoogleKind(source.kind)) {
    const login = await resolveClientLogin(source.clientAccountId, source.kind);
    // Until the client accepts the grey manager's link, every call would fail and
    // still spend the shared developer-token quota.
    if (source.kind === "GOOGLE_ADS" && login.kind === "GREY" && source.linkStatus !== "ACTIVE") {
      throw new ClientLoginError("not_connected", "GOOGLE_ADS", "GREY");
    }
    return login;
  }

  if (source.kind === "CALLRAIL" || source.kind === "FACEBOOK_ADS") {
    const service = source.kind === "CALLRAIL" ? "CALLRAIL" : "META";
    const row = await prisma.agencyConnection.findUnique({
      where: { agencyId_service: { agencyId: client.agencyId, service } },
      select: { id: true, status: true },
    });
    if (!row) throw refuse(source, "not_connected");
    if (row.status !== "CONNECTED") throw refuse(source, "broken");
    let secrets: Record<string, string>;
    try {
      secrets = await getConnectionSecrets(client.agencyId, service);
    } catch (err) {
      if (err instanceof AgencyConnectionError) throw refuse(source, "broken");
      throw err;
    }
    if (source.kind === "CALLRAIL") {
      if (!secrets.apiKey || !client.callrailAccountId) throw refuse(source, "not_connected");
      return {
        kind: "CALLRAIL",
        agencyId: client.agencyId,
        apiKey: secrets.apiKey,
        accountId: client.callrailAccountId,
        credentialKey: `CALLRAIL:${row.id}`,
      };
    }
    if (!secrets.userToken) throw refuse(source, "broken");
    return { kind: "META", agencyId: client.agencyId, userToken: secrets.userToken, credentialKey: `META:${row.id}` };
  }

  // HighLevel: the location's own install.
  const loc = await prisma.ghlLocation.findUnique({ where: { locationId: source.externalId }, select: { locationId: true } });
  if (!loc) throw refuse(source, "not_connected");
  return { kind: "GHL", locationId: loc.locationId, credentialKey: `GHL:${loc.locationId}` };
}

/**
 * After a 401: a fresh login. Google drops every cached token the walk could
 * have used, so the next resolve refreshes and notices a revoked grant (which
 * marks it BROKEN). Others re-read their connection (it may have been
 * reconnected); HighLevel forces its token refresh on the next call.
 */
export async function refreshFetchLogin(source: SourceRow, login: FetchLogin): Promise<FetchLogin> {
  if (isGoogleKind(source.kind)) {
    await forgetClientLogin(source.clientAccountId, source.kind);
    return resolveFetchLogin(source);
  }
  if (!isGoogleLogin(login) && login.kind === "GHL") {
    await prisma.ghlLocation.update({ where: { locationId: login.locationId }, data: { tokenExpiresAt: new Date(0) } });
  }
  return resolveFetchLogin(source);
}

const BROKEN_MESSAGE = "The analytics fetch was refused twice (401), so this login was marked broken. Reconnect it.";

/**
 * A second 401: the error to throw. Google: the client's own login (CLIENT row)
 * is marked BROKEN; a shared login (agency, grey) is left alone and only this
 * source fails (SourceAccessError). CallRail/Meta: the agency's connection. HighLevel installs have no
 * status, so the fetch fails without marking anything (reinstall needed).
 */
export async function markFetchLoginBroken(source: SourceRow, login: FetchLogin): Promise<Error> {
  if (isGoogleLogin(login) && isGoogleKind(source.kind)) {
    const [kind, rowId] = login.credentialKey.split(":") as [LoginKind, string];
    await forgetClientLogin(source.clientAccountId, source.kind);
    if (kind === "CLIENT") {
      // The client's own login serves only this client.
      await prisma.clientConnection.updateMany({
        where: { id: rowId, status: "CONNECTED" },
        data: { status: "BROKEN", lastError: BROKEN_MESSAGE },
      });
      dropClientLoginToken(source.clientAccountId, source.kind);
      return new ClientLoginError("broken", source.kind, kind);
    }
    // The grey account and an agency's own Google serve many clients (and the
    // grey one sends every agency's email). The refresh just succeeded, so the
    // grant is alive: this property is what's refused. Fail only this source;
    // a dead grant is caught by the refresh (invalid_grant → resolver marks it).
    return new SourceAccessError(source.kind, "401 after a fresh token");
  }
  const l = login as AgencyConnectionLogin;
  if (l.kind === "CALLRAIL" || l.kind === "META") {
    await markConnectionBroken(l.agencyId, l.kind, BROKEN_MESSAGE);
  }
  return new SourceLoginError("broken", source.kind);
}
