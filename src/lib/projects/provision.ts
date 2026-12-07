import { ProjectKind } from "@prisma/client";
import prisma from "@/lib/prisma";
import { releasePortalUsersOnClientChange, snapshotProjectClients } from "@/lib/agencies/portal-access";
import { newClientEmailError } from "@/lib/clients/new-client";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import {
  ClientAgencyConflictError,
  addProjectServices,
  buildClientDedupKey,
  ensureClientAccount,
  listProjectServiceRows,
  normalizeBusinessName,
  normalizeClientEmail,
  parseServiceSelections,
} from "@/lib/onboarding/services";
import type { ServiceSelection } from "@/lib/onboarding/catalog";

/**
 * Create-or-update a project for the external API and the MCP server
 * (`POST /api/ext/projects` and `create_client_project`), so the two can't drift.
 *
 * The agency rule: a client project must name its agency. Nothing defaults to
 * Magnet, so a white-label client can never land under us by omission.
 * Internal projects have no client and need no agency.
 */

export class ProvisionError extends Error {
  constructor(message: string, public statusCode: 400 | 404 | 409) {
    super(message);
    this.name = "ProvisionError";
  }
}

export const AGENCY_REQUIRED =
  "Name the agency for this client (agencyId). Use list_agencies to find it; Magnet's own clients use agency_magnet.";

export interface ProvisionInput {
  name: string;
  ownerId: string;
  description?: string | null;
  clientEmail?: unknown;
  contactName?: string | null;
  memberIds?: string[];
  departmentIds?: string[];
  /** Raw services list: "SEO" or { code, package } entries. */
  services?: unknown;
  /** "CLIENT" | "INTERNAL". Inferred when omitted. */
  kind?: string | null;
  agencyId?: string | null;
}

export type ProvisionAgency = { id: string; name: string; kind: "HOUSE" | "WHITE_LABEL" };

export interface ProvisionData {
  projectId: string;
  created: boolean;
  adopted?: true;
  servicesAdded: number;
  services: string[];
  serviceWarning?: string;
  clientAccountId: string | null;
  agency: ProvisionAgency | null;
}

export interface ProvisionResult {
  status: 200 | 201;
  data: ProvisionData;
}

function resolveKind(raw: string | null | undefined, clientEmail: string | null, agencyId: string): ProjectKind {
  const k = raw?.trim().toUpperCase();
  if (k === "INTERNAL") return ProjectKind.INTERNAL;
  if (k === "CLIENT") return ProjectKind.CLIENT;
  return clientEmail || agencyId ? ProjectKind.CLIENT : ProjectKind.INTERNAL;
}

async function withAgencyConflict<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ClientAgencyConflictError) throw new ProvisionError(e.message, 409);
    throw e;
  }
}

export async function provisionProject(input: ProvisionInput): Promise<ProvisionResult> {
  const name = input.name.trim();
  const description = input.description?.trim() || null;
  const ownerId = input.ownerId;
  const clientEmail = normalizeClientEmail(input.clientEmail);
  const contactName = input.contactName?.trim() || null;
  const memberIds = (input.memberIds ?? []).filter((id) => typeof id === "string");
  const departmentIds = (input.departmentIds ?? []).filter((id) => typeof id === "string");
  const agencyId = input.agencyId?.trim() ?? "";

  if (!name) throw new ProvisionError("Project name is required", 400);
  if (!ownerId) throw new ProvisionError("ownerId is required", 400);

  const kind = resolveKind(input.kind, clientEmail, agencyId);

  // The agency rule comes first, before any lookup or write.
  let agency: ProvisionAgency | null = null;
  if (kind === ProjectKind.CLIENT) {
    if (!agencyId) throw new ProvisionError(AGENCY_REQUIRED, 400);
    agency = await prisma.agency.findUnique({
      where: { id: agencyId },
      select: { id: true, name: true, kind: true },
    });
    if (!agency) throw new ProvisionError(`No agency with id "${agencyId}". Use list_agencies.`, 400);
    const emailError = newClientEmailError(clientEmail ?? "", agency.kind);
    if (emailError) throw new ProvisionError(emailError, 400);
  }

  let serviceCodes: ServiceSelection[] = [];
  if (input.services !== undefined) {
    const parsed = parseServiceSelections(await loadCatalog(), input.services);
    if (parsed.invalid.length > 0) {
      throw new ProvisionError(`Unknown service/package: ${parsed.invalid.join(", ")}`, 400);
    }
    serviceCodes = parsed.valid;
  }
  if (serviceCodes.length > 0 && kind !== ProjectKind.CLIENT) {
    throw new ProvisionError("Services belong to a client; an internal project can't have them", 400);
  }

  const owner = await prisma.user.findUnique({ where: { id: ownerId }, select: { id: true, isActive: true } });
  if (!owner || !owner.isActive) throw new ProvisionError("Owner not found or inactive", 404);

  // Same (client, business name) → a repeat purchase: merge, never duplicate.
  const clientDedupKey = kind === ProjectKind.CLIENT ? buildClientDedupKey(clientEmail, name) : null;

  /** Link a found project to a client under this agency and merge services. */
  type Found = { agencyId: string; clientAccountId: string | null; clientAccount: { agencyId: string } | null };
  const mergeInto = async (
    projectId: string,
    extra: { adopted?: true } = {},
    known?: Found,
  ): Promise<ProvisionResult> => {
    const p: Found | null =
      known ??
      (await prisma.project.findUnique({
        where: { id: projectId },
        select: { agencyId: true, clientAccountId: true, clientAccount: { select: { agencyId: true } } },
      }));
    if (p?.clientAccount && agency && p.clientAccount.agencyId !== agency.id) {
      throw new ProvisionError(
        "This project's client is under another agency. Move it there first, or check the details.",
        409,
      );
    }
    // A client-less project only joins another agency from the house (the team's own work).
    if (p && !p.clientAccount && agency && p.agencyId !== agency.id && p.agencyId !== HOUSE_AGENCY_ID) {
      throw new ProvisionError("This project belongs to another agency. Check the details.", 409);
    }
    let clientAccountId = p?.clientAccountId ?? null;
    if (!clientAccountId && agency) {
      const ensured = await withAgencyConflict(() =>
        ensureClientAccount({ businessName: name, contactEmail: clientEmail, contactName, agencyId: agency!.id }),
      );
      clientAccountId = ensured.id;
      // The project takes its client's agency (the composite FK requires it).
      // Portal users of the project's earlier (client-less) life don't carry
      // over (E2 review); one transaction with the client write.
      const linkedClientId = clientAccountId;
      const agencyId = agency.id;
      await prisma.$transaction(async (tx) => {
        const before = await snapshotProjectClients([projectId], tx);
        await tx.project.update({ where: { id: projectId }, data: { clientAccountId: linkedClientId, agencyId } });
        await releasePortalUsersOnClientChange(before, tx);
      });
    }
    const added = serviceCodes.length > 0 && clientAccountId ? await addProjectServices(projectId, serviceCodes) : 0;
    const rows = await listProjectServiceRows(projectId);
    return {
      status: 200,
      data: {
        projectId,
        created: false,
        ...extra,
        servicesAdded: added,
        services: rows.map((r) => r.code),
        clientAccountId,
        agency,
      },
    };
  };

  // A white-label client may have no email, so there's no dedup key: match it by
  // agency and business name, so a retry or repeat purchase doesn't duplicate it.
  if (!clientDedupKey && kind === ProjectKind.CLIENT && agency?.kind === "WHITE_LABEL") {
    const wantName = normalizeBusinessName(name);
    const sameAgency = await prisma.clientAccount.findMany({
      where: { agencyId: agency.id, project: { isNot: null } },
      select: { id: true, businessName: true, project: { select: { id: true } } },
    });
    const match = sameAgency.find((c) => normalizeBusinessName(c.businessName) === wantName);
    if (match?.project) {
      return mergeInto(match.project.id, {}, { agencyId: agency.id, clientAccountId: match.id, clientAccount: { agencyId: agency.id } });
    }
  }

  if (clientDedupKey) {
    const existing = await prisma.project.findUnique({
      where: { clientDedupKey },
      select: { id: true, agencyId: true, clientAccountId: true, clientAccount: { select: { agencyId: true } } },
    });
    if (existing) return mergeInto(existing.id, {}, existing);
  }

  // A project may pre-exist without a dedup key (made in the UI, or before
  // dedup existed). Adopt one with this client linked and the same name.
  if (clientEmail && clientDedupKey) {
    const keyless = await prisma.project.findMany({
      where: { clientDedupKey: null, clientUsers: { some: { email: clientEmail } } },
      select: { id: true, name: true, clientAccount: { select: { agencyId: true } } },
    });
    const wantName = normalizeBusinessName(name);
    const match = keyless.find((p) => normalizeBusinessName(p.name) === wantName);
    if (match) {
      // Check the agency before writing anything to the matched project.
      if (match.clientAccount && agency && match.clientAccount.agencyId !== agency.id) {
        throw new ProvisionError(
          "This project's client is under another agency. Move it there first, or check the details.",
          409,
        );
      }
      let adopted = true;
      try {
        await prisma.project.update({ where: { id: match.id }, data: { clientEmail, clientDedupKey } });
      } catch (e) {
        if ((e as { code?: string })?.code === "P2002") adopted = false;
        else throw e;
      }
      if (adopted) return mergeInto(match.id, { adopted: true });
    }
  }

  let deptMemberIds: string[] = [];
  if (departmentIds.length > 0) {
    const deptUsers = await prisma.user.findMany({
      where: { departments: { some: { id: { in: departmentIds } } }, isActive: true },
      select: { id: true },
    });
    deptMemberIds = deptUsers.map((u) => u.id);
  }
  const allMemberIds = [...new Set([ownerId, ...memberIds, ...deptMemberIds])];

  // Client first: the client record carries the agency; services live on it.
  let clientAccountId: string | null = null;
  if (agency) {
    const ensured = await withAgencyConflict(() =>
      ensureClientAccount({ businessName: name, contactEmail: clientEmail, contactName, agencyId: agency!.id }),
    );
    clientAccountId = ensured.id;
  }

  /**
   * A client has at most one project (clientAccountId is unique). A bare one may already exist, made lazily
   * by the portal's first task (agency tasks); adopt it instead of colliding. Sets the email and dedup key
   * when unset and the key is free.
   */
  const adoptClientProject = async (linkedClientId: string): Promise<ProvisionResult | null> => {
    const existing = await prisma.project.findUnique({
      where: { clientAccountId: linkedClientId },
      select: {
        id: true,
        agencyId: true,
        clientAccountId: true,
        clientEmail: true,
        clientDedupKey: true,
        clientAccount: { select: { agencyId: true } },
        owner: { select: { role: true } },
      },
    });
    if (!existing) return null;
    // A lazily made project has the agency user as owner and no team members: hand it to this
    // call's owner and add the requested members and departments, so the team can open it.
    await prisma.project.update({
      where: { id: existing.id },
      data: {
        ...(existing.owner?.role === "AGENCY" && { ownerId }),
        members: { connect: allMemberIds.map((id) => ({ id })) },
        ...(departmentIds.length > 0 && { departments: { connect: departmentIds.map((id) => ({ id })) } }),
      },
    });
    const data: { clientEmail?: string; clientDedupKey?: string } = {};
    if (clientEmail && !existing.clientEmail) data.clientEmail = clientEmail;
    if (clientDedupKey && !existing.clientDedupKey) data.clientDedupKey = clientDedupKey;
    if (Object.keys(data).length > 0) {
      try {
        await prisma.project.update({ where: { id: existing.id }, data });
      } catch (e) {
        // The key went to another project in a race: still adopt, without the key.
        if ((e as { code?: string })?.code !== "P2002") throw e;
        if (data.clientEmail) await prisma.project.update({ where: { id: existing.id }, data: { clientEmail: data.clientEmail } });
      }
    }
    return mergeInto(existing.id, { adopted: true }, existing);
  };
  if (clientAccountId) {
    const adopted = await adoptClientProject(clientAccountId);
    if (adopted) return adopted;
  }

  let project: { id: string };
  try {
    project = await prisma.project.create({
      data: {
        name,
        description,
        ownerId,
        kind,
        // Its client's agency; an internal project is the team's own (house) work.
        agencyId: agency?.id ?? HOUSE_AGENCY_ID,
        ...(clientAccountId && { clientAccountId }),
        ...(clientEmail && kind === ProjectKind.CLIENT && { clientEmail }),
        ...(clientDedupKey && { clientDedupKey }),
        members: { connect: allMemberIds.map((id) => ({ id })) },
        ...(departmentIds.length > 0 && { departments: { connect: departmentIds.map((id) => ({ id })) } }),
      },
    });
  } catch (e) {
    // Race: two calls for the same new (client, business) both got here.
    if (clientDedupKey && (e as { code?: string })?.code === "P2002") {
      const winner = await prisma.project.findUnique({ where: { clientDedupKey }, select: { id: true } });
      if (winner) return mergeInto(winner.id);
    }
    // Race: a project for this client appeared (portal task, or a parallel call) after the check above.
    if (clientAccountId && (e as { code?: string })?.code === "P2002") {
      const adopted = await adoptClientProject(clientAccountId);
      if (adopted) return adopted;
    }
    throw e;
  }

  // Report the real inserted count: anything short on a fresh project is a drop.
  let servicesAdded = 0;
  let serviceWarning: string | undefined;
  if (serviceCodes.length > 0 && clientAccountId) {
    servicesAdded = await addProjectServices(project.id, serviceCodes);
    if (servicesAdded < serviceCodes.length) {
      serviceWarning = `Requested ${serviceCodes.length} service(s) but only ${servicesAdded} were written. Verify the client's services before onboarding.`;
      console.error(
        "[provisionProject] service under-write",
        JSON.stringify({
          projectId: project.id,
          clientAccountId,
          requested: serviceCodes.map((s) => `${s.code}:${s.packageKey ?? "(no-tier)"}`),
          inserted: servicesAdded,
        }),
      );
    }
  }

  return {
    status: 201,
    data: {
      projectId: project.id,
      created: true,
      servicesAdded,
      services: serviceCodes.map((s) => s.code),
      ...(serviceWarning && { serviceWarning }),
      clientAccountId,
      agency,
    },
  };
}
