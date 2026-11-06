import prisma from "@/lib/prisma";
import { normalizeClientEmail, buildClientDedupKey } from "@/lib/onboarding/services";

export class ClientAssignValidationError extends Error {
  constructor(
    message: string,
    public statusCode: 400 | 404 | 409,
    /** For 409 collisions: the project that already owns the (client, name) key. */
    public conflictProjectId?: string,
  ) {
    super(message);
    this.name = "ClientAssignValidationError";
  }
}

export interface AssignClientInput {
  projectId: string;
  clientEmail: string;
  /** Display name — used ONLY when creating a brand-new CLIENT account. */
  name?: string | null;
}

export interface AssignClientResult {
  projectId: string;
  clientEmail: string;
  clientUserId: string;
  accountCreated: boolean;
  clientUsers: { id: string; email: string; name: string | null; isActive: boolean }[];
}

async function loadClientUsers(projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      clientUsers: {
        where: { role: "CLIENT" },
        select: { id: true, email: true, name: true, isActive: true },
      },
    },
  });
  return project?.clientUsers ?? [];
}

/**
 * Assign a client to a project by email: stamp `clientEmail` + the compound
 * `clientDedupKey` (email + the project's business name) and find-or-create the
 * CLIENT user, linking it to `clientUsers` so the client sees the project in
 * their portal. Idempotent re-link. One client may own many projects — the only
 * collision is another project with the SAME business name already assigned to
 * this client.
 *
 * Throws ClientAssignValidationError:
 *   - 400 invalid email
 *   - 404 project not found
 *   - 409 same-name collision (conflictProjectId set) OR a non-CLIENT account
 *
 * Shared by the external REST route and the MCP tool so the write path can't
 * drift apart (the templates/create.ts pattern).
 */
export async function assignClientToProject(
  input: AssignClientInput,
): Promise<AssignClientResult> {
  const clientEmail = normalizeClientEmail(input.clientEmail);
  if (!clientEmail) {
    throw new ClientAssignValidationError("clientEmail is required", 400);
  }
  const name = typeof input.name === "string" ? input.name.trim() || null : null;

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    select: {
      id: true,
      name: true,
      clientAccount: { select: { agency: { select: { kind: true } } } },
    },
  });
  if (!project) {
    throw new ClientAssignValidationError("Project not found", 404);
  }
  if (project.clientAccount?.agency.kind === "WHITE_LABEL") {
    throw new ClientAssignValidationError("White label clients don't get portal access", 409);
  }

  // Dedup key for THIS project = client + this project's business name. A
  // client can be on many projects; the only collision is another project with
  // the same business name already assigned to this client.
  const clientDedupKey = buildClientDedupKey(clientEmail, project.name);
  const keyOwner = await prisma.project.findUnique({
    where: { clientDedupKey: clientDedupKey ?? " " },
    select: { id: true },
  });
  if (keyOwner && keyOwner.id !== project.id) {
    throw new ClientAssignValidationError(
      "This client already has a project with this business name",
      409,
      keyOwner.id,
    );
  }

  // Resolve the CLIENT user: reuse an existing CLIENT, reactivate if dormant,
  // create one if absent, or reject if a non-CLIENT (team) account owns the
  // email. Password stays null — clients sign in via the magic-link portal.
  const existing = await prisma.user.findUnique({
    where: { email: clientEmail },
    select: { id: true, role: true, isActive: true },
  });

  let clientUserId: string;
  let accountCreated = false;
  if (!existing) {
    const created = await prisma.user.create({
      data: { email: clientEmail, name, password: null, role: "CLIENT", isActive: true },
      select: { id: true },
    });
    clientUserId = created.id;
    accountCreated = true;
  } else if (existing.role === "CLIENT") {
    clientUserId = existing.id;
    if (!existing.isActive) {
      await prisma.user.update({ where: { id: existing.id }, data: { isActive: true } });
    }
  } else {
    throw new ClientAssignValidationError(
      "A non-client account already uses this email",
      409,
    );
  }

  // Stamp the tag + dedup key + link the client in one update. `connect` is
  // idempotent, so re-assigning the same client is a safe no-op. Catch a P2002
  // race (concurrent assign of the same business name) as the 409 collision.
  try {
    await prisma.project.update({
      where: { id: project.id },
      data: {
        clientEmail,
        ...(clientDedupKey && { clientDedupKey }),
        clientUsers: { connect: { id: clientUserId } },
      },
    });
  } catch (e) {
    if (typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002") {
      const owner = await prisma.project.findUnique({
        where: { clientDedupKey: clientDedupKey ?? " " },
        select: { id: true },
      });
      throw new ClientAssignValidationError(
        "This client already has a project with this business name",
        409,
        owner?.id,
      );
    }
    throw e;
  }

  return {
    projectId: project.id,
    clientEmail,
    clientUserId,
    accountCreated,
    clientUsers: await loadClientUsers(project.id),
  };
}
