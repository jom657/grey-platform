import { createHmac, timingSafeEqual } from "crypto";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";
import type { AgencyService } from "./constants";

/**
 * A white-label agency's login is missing or broken. Callers must stop here:
 * falling back to our own accounts would expose us to the agency's clients.
 */
export class AgencyConnectionError extends Error {
  constructor(
    public service: AgencyService,
    public agencyName: string | null,
  ) {
    super(`${agencyName ?? "This agency"} has no working ${service} connection`);
    this.name = "AgencyConnectionError";
  }
}

export async function saveConnection(
  agencyId: string,
  service: AgencyService,
  secrets: Record<string, string>,
  label: string | null,
  /** Google logins: the OAuth client the grant was made on (B4 reconnect flag). Others leave it as is. */
  oauthClientId?: string,
  /** A transaction to write in (the Gmail mailbox guard, src/lib/agencies/mailbox.ts). */
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<void> {
  const secretsEnc = encryptKey(JSON.stringify(secrets));
  await db.agencyConnection.upsert({
    where: { agencyId_service: { agencyId, service } },
    create: { agencyId, service, secretsEnc, label, oauthClientId },
    update: { secretsEnc, label, status: "CONNECTED", lastError: null, ...(oauthClientId ? { oauthClientId } : {}) },
  });
}

export async function getConnectionSecrets(
  agencyId: string,
  service: AgencyService,
): Promise<Record<string, string>> {
  const row = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service } },
    select: { status: true, secretsEnc: true, agency: { select: { name: true } } },
  });
  if (!row || row.status !== "CONNECTED") {
    throw new AgencyConnectionError(service, row?.agency.name ?? null);
  }
  return JSON.parse(decryptKey(row.secretsEnc)) as Record<string, string>;
}

/** Returns true when this changed the state, so callers alert only once. */
export async function markConnectionBroken(
  agencyId: string,
  service: AgencyService,
  error: string,
): Promise<boolean> {
  const { count } = await prisma.agencyConnection.updateMany({
    where: { agencyId, service, status: "CONNECTED" },
    data: { status: "BROKEN", lastError: error },
  });
  return count > 0;
}

export async function markConnectionHealthy(agencyId: string, service: AgencyService): Promise<void> {
  await prisma.agencyConnection.updateMany({
    where: { agencyId, service, status: "BROKEN" },
    data: { status: "CONNECTED", lastError: null },
  });
}

/** For display. Never selects the secrets. */
export async function listConnections(agencyId: string) {
  return prisma.agencyConnection.findMany({
    where: { agencyId },
    select: {
      id: true,
      service: true,
      label: true,
      status: true,
      lastError: true,
      oauthClientId: true,
      updatedAt: true,
    },
  });
}

/**
 * The secret in an agency's webhook URLs. Derived, not stored, so admins can
 * see the URL again any time and each connection's URL only proves itself.
 */
export function webhookTokenFor(connectionId: string): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return createHmac("sha256", secret).update(`agency-webhook:${connectionId}`).digest("hex");
}

/** The URL the agency pastes into CallRail or its Whapi channel (null for other services). */
export function agencyWebhookUrl(connectionId: string, service: string): string | null {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  const t = webhookTokenFor(connectionId);
  if (service === "CALLRAIL") return `${base}/api/integrations/callrail/webhooks/${connectionId}?t=${t}`;
  if (service === "WHATSAPP") return `${base}/api/whatsapp/webhook/agency/${connectionId}?t=${t}`;
  return null;
}

export function verifyWebhookToken(connectionId: string, token: string): boolean {
  const expected = Buffer.from(webhookTokenFor(connectionId));
  const given = Buffer.from(token ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
