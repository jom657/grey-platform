// Agency reporting logins (spec §5.3): extra Google logins an agency connects,
// each one grant covering GBP, Ads, GA and GSC read scopes. A client's data
// source can be tied to one (ClientDataSource.agencyLoginId); the resolver then
// uses that login alone (src/lib/platform/client-login.ts, agencyLoginStep).
// Secrets are encrypted like ClientConnection.secretsEnc and never returned or logged.
import prisma from "@/lib/prisma";
import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";
import { REPORTING_SCOPES, type GoogleGrant } from "@/lib/agencies/google-oauth";
import { notifyDiscord } from "@/lib/notifications/discord";
import { platformGoogleClient } from "@/lib/platform/google";
import {
  ClientLoginError,
  cacheAccessToken,
  cachedAccessToken,
  refreshAccessToken,
  type LoginService,
} from "@/lib/platform/client-login";

export type ReportingLogin = { id: string; accountEmail: string; status: "CONNECTED" | "BROKEN" };

export async function listReportingLogins(agencyId: string): Promise<ReportingLogin[]> {
  const rows = await prisma.agencyGoogleLogin.findMany({
    where: { agencyId },
    orderBy: { accountEmail: "asc" },
    select: { id: true, accountEmail: true, status: true },
  });
  return rows.map((r) => ({
    id: r.id,
    accountEmail: r.accountEmail,
    status: r.status === "CONNECTED" ? "CONNECTED" : "BROKEN",
  }));
}

/** Upsert on (agency, address): a reconnect replaces the grant and clears BROKEN. Returns the login id. */
export async function saveReportingLogin(agencyId: string, grant: GoogleGrant): Promise<string> {
  const accountEmail = grant.email?.trim().toLowerCase();
  if (!accountEmail) throw new Error("Google didn't return the address that signed in");
  const data = {
    secretsEnc: encryptKey(JSON.stringify({ refreshToken: grant.refreshToken, accountEmail })),
    scopes: REPORTING_SCOPES.split(" "),
    oauthClientId: grant.oauthClientId,
    status: "CONNECTED",
    lastError: null,
  };
  const row = await prisma.agencyGoogleLogin.upsert({
    where: { agencyId_accountEmail: { agencyId, accountEmail } },
    create: { agencyId, accountEmail, ...data },
    update: data,
    select: { id: true },
  });
  return row.id;
}

/**
 * An access token for one reporting login. A BROKEN login, or a refresh Google
 * rejects with invalid_grant (the row turns BROKEN, with the reason), throws
 * ClientLoginError "broken": never a fall back to another login.
 */
export async function reportingLoginToken(loginId: string, service: LoginService = "GOOGLE_GBP"): Promise<string> {
  const key = `agencylogin:${loginId}`;
  const hit = cachedAccessToken(key);
  if (hit) return hit;
  const row = await prisma.agencyGoogleLogin.findUnique({
    where: { id: loginId },
    select: { id: true, status: true, secretsEnc: true },
  });
  if (!row) throw new ClientLoginError("not_connected", service, "AGENCY");
  if (row.status !== "CONNECTED") throw new ClientLoginError("broken", service, "AGENCY");
  const client = platformGoogleClient();
  const refreshToken = (JSON.parse(decryptKey(row.secretsEnc)) as { refreshToken?: string }).refreshToken;
  if (!client || !refreshToken) throw new ClientLoginError("broken", service, "AGENCY");
  const res = await refreshAccessToken(client, refreshToken);
  if (res === "revoked") {
    const { count } = await prisma.agencyGoogleLogin.updateMany({
      where: { id: loginId, status: "CONNECTED" },
      data: { status: "BROKEN", lastError: "Google access was revoked or expired" },
    });
    if (count > 0) {
      await notifyDiscord("agency-leads", {
        content: "An agency's reporting login stopped working, so the reports that use it have stopped. Reconnect it from the agency's add clients page.",
      });
    }
    throw new ClientLoginError("broken", service, "AGENCY");
  }
  cacheAccessToken(key, res.accessToken, res.expiresIn);
  return res.accessToken;
}
