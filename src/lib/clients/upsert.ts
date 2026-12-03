import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { enqueueVaultCollection } from "@/lib/vault/queue";
import type { MagnetClientRow } from "@/lib/magnet/clients-admin";
import { getMagnetClient } from "@/lib/magnet/clients-admin";
import { findMagnetClientByBusinessName } from "@/lib/magnet/queries";
import { isMagnetConfigured } from "@/lib/magnet/db";
import { syncClientAccountToMagnet } from "./sync-magnet";
import { linkOrCreateAgentClientForAccount } from "./bridge";

export type FrontPage = Record<string, unknown>;

/** Trim a string-ish value to a non-empty string, else undefined. */
function nonEmpty(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length ? t : undefined;
}

/** Parse the JSON-string ProjectOverview.sectionData → its `frontPage` object. */
export function parseFrontPage(sectionData: string | null): FrontPage {
  if (!sectionData) return {};
  try {
    const parsed = JSON.parse(sectionData) as Record<string, unknown>;
    return (parsed.frontPage as FrontPage) ?? {};
  } catch {
    return {};
  }
}

interface BuildInput {
  projectName: string;
  clientEmail: string | null;
  frontPage: FrontPage;
  magnetRow?: MagnetClientRow | null;
}

/**
 * Build the ClientAccount field set from a project's onboarding front-page data
 * and (optionally) its resolved magnet `clients` row. Identity/contact prefer
 * the front-page answers; platform IDs + extras come from the magnet row.
 *
 * Only non-empty values are included so this can be spread into a Prisma
 * `update` without clobbering existing values with blanks. `forCreate` includes
 * the required `businessName` and status defaults.
 */
export function buildClientAccountData(
  { projectName, clientEmail, frontPage: fp, magnetRow }: BuildInput,
  { forCreate }: { forCreate: boolean }
): Prisma.ClientAccountUncheckedCreateInput | Prisma.ClientAccountUpdateInput {
  const businessName =
    nonEmpty(fp.companyName) ??
    nonEmpty(magnetRow?.business_name) ??
    nonEmpty(magnetRow?.client_name) ??
    projectName;

  const data: Record<string, unknown> = {
    contactName: nonEmpty(fp.clientName) ?? nonEmpty(magnetRow?.client_name),
    website: nonEmpty(fp.website) ?? nonEmpty(magnetRow?.website),
    contactEmail: nonEmpty(fp.businessEmail) ?? nonEmpty(clientEmail),
    phone: nonEmpty(fp.businessPhone),
    address: nonEmpty(fp.businessAddress),
    serviceArea: nonEmpty(fp.serviceArea),
  };

  if (magnetRow) {
    data.magnetClientId = magnetRow.id;
    data.gaId = nonEmpty(magnetRow.ga_id);
    data.fbAccountId = nonEmpty(magnetRow.fb_account_id);
    data.googleAdsId = nonEmpty(magnetRow.google_ads_id);
    data.lsaCustomerId = nonEmpty(magnetRow.lsa_customer_id);
    data.ghlLocationId = nonEmpty(magnetRow.ghl_location_id);
    data.services = nonEmpty(magnetRow.services);
    data.clientDrive = nonEmpty(magnetRow.client_drive);
    data.clientSheet = nonEmpty(magnetRow.client_sheet);
    data.swydoDashboardLink = nonEmpty(magnetRow.swydo_dasboard_link);
    data.geogrids = nonEmpty(magnetRow.geogrids);
    data.geogridLinks = nonEmpty(magnetRow.geogrid_links);
    data.reviewLink = nonEmpty(magnetRow.review_link);
    data.adviceLocalLink = nonEmpty(magnetRow.advice_local_link);
    if (magnetRow.client_status === false) data.status = "ARCHIVED";
  }

  // Drop undefined keys so update() never nulls out existing values.
  for (const k of Object.keys(data)) {
    if (data[k] === undefined) delete data[k];
  }

  if (forCreate) {
    data.businessName = businessName;
  } else if (nonEmpty(fp.companyName) || magnetRow?.business_name) {
    // Only refresh the name on update when we have a real candidate.
    data.businessName = businessName;
  }

  return data as
    | Prisma.ClientAccountUncheckedCreateInput
    | Prisma.ClientAccountUpdateInput;
}

/**
 * Resolve the full magnet `clients` row for a project: explicit magnetClientId
 * first, then a case-insensitive business-name match. Returns null when the
 * magnet DB is unconfigured or nothing matches.
 */
export async function resolveMagnetRow(project: {
  name: string;
  magnetClientId: number | null;
}): Promise<MagnetClientRow | null> {
  if (!isMagnetConfigured()) return null;
  if (project.magnetClientId != null) {
    const row = await getMagnetClient(project.magnetClientId);
    if (row) return row;
  }
  const match = await findMagnetClientByBusinessName(project.name);
  if (!match) return null;
  return getMagnetClient(match.id);
}

/**
 * Upsert the canonical ClientAccount for a single project and link it. Called
 * from the onboarding write path. Imports the resolved magnet row and (by
 * default) write-throughs the result so analytics has a join key from day one.
 */
export async function upsertClientAccountForProject(
  projectId: string,
  {
    writeThrough = true,
    frontPage: frontPageOverride,
  }: { writeThrough?: boolean; frontPage?: FrontPage } = {}
): Promise<{ clientAccountId: string; created: boolean } | null> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      kind: true,
      clientEmail: true,
      magnetClientId: true,
      clientAccountId: true,
      overview: { select: { sectionData: true } },
    },
  });
  if (!project) return null;
  // Internal/team projects have no client — never create/sync a hub record.
  if (project.kind === "INTERNAL") return null;

  const frontPage =
    frontPageOverride ?? parseFrontPage(project.overview?.sectionData ?? null);
  const magnetRow = await resolveMagnetRow(project);

  let clientAccountId = project.clientAccountId;
  let created = false;

  if (clientAccountId) {
    const data = buildClientAccountData(
      { projectName: project.name, clientEmail: project.clientEmail, frontPage, magnetRow },
      { forCreate: false }
    );
    await prisma.clientAccount.update({
      where: { id: clientAccountId },
      data: data as Prisma.ClientAccountUpdateInput,
    });
  } else {
    const data = buildClientAccountData(
      { projectName: project.name, clientEmail: project.clientEmail, frontPage, magnetRow },
      { forCreate: true }
    );
    const account = await prisma.clientAccount.create({
      data: { ...(data as Prisma.ClientAccountUncheckedCreateInput), agencyId: HOUSE_AGENCY_ID },
    });
    clientAccountId = account.id;
    created = true;
    void enqueueVaultCollection(account.id);
    await prisma.project.update({
      where: { id: projectId },
      data: {
        clientAccountId,
        agencyId: account.agencyId,
        // Keep legacy pointer in sync for resolveMagnetClient back-compat.
        ...(account.magnetClientId != null
          ? { magnetClientId: account.magnetClientId }
          : {}),
      },
    });

    // Forward bridge: keep the new hub record 1:1 with an agent Client.
    // Best-effort — never block account creation on this.
    try {
      await linkOrCreateAgentClientForAccount(clientAccountId);
    } catch (e) {
      console.error("[bridge] linkOrCreateAgentClientForAccount failed", e);
    }
  }

  if (writeThrough) {
    const account = await prisma.clientAccount.findUnique({
      where: { id: clientAccountId },
    });
    if (account) await syncClientAccountToMagnet(account);
  }

  return { clientAccountId, created };
}

/**
 * Reverse sync: push a ClientAccount's identity/contact fields down into its
 * linked project's `ProjectOverview.sectionData.frontPage`, so a company edit
 * on the Clients page shows up in the project's Client Details tab. Only writes
 * non-empty hub values (never blanks an existing front-page field). No-op when
 * the account has no linked project.
 */
export async function syncClientAccountToProjectOverview(
  clientAccountId: string
): Promise<void> {
  const account = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: {
      businessName: true,
      contactName: true,
      website: true,
      contactEmail: true,
      phone: true,
      address: true,
      serviceArea: true,
      project: {
        select: { id: true, overview: { select: { sectionData: true } } },
      },
    },
  });
  if (!account?.project) return;

  const current = account.project.overview?.sectionData
    ? (JSON.parse(account.project.overview.sectionData) as Record<string, unknown>)
    : {};
  const frontPage = { ...((current.frontPage as Record<string, unknown>) ?? {}) };

  const put = (key: string, val: string | null) => {
    if (val && val.trim()) frontPage[key] = val;
  };
  put("companyName", account.businessName);
  put("clientName", account.contactName);
  put("website", account.website);
  put("businessEmail", account.contactEmail);
  put("businessPhone", account.phone);
  put("businessAddress", account.address);
  put("serviceArea", account.serviceArea);

  const merged = { ...current, frontPage };
  await prisma.projectOverview.upsert({
    where: { projectId: account.project.id },
    create: { projectId: account.project.id, sectionData: JSON.stringify(merged) },
    update: { sectionData: JSON.stringify(merged) },
  });
}
