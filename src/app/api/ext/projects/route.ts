import { NextResponse } from "next/server";
import { ProjectKind } from "@prisma/client";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import {
  parseServiceSelections,
  addProjectServices,
  listProjectServiceRows,
  ensureClientAccount,
  normalizeClientEmail,
  buildClientDedupKey,
  normalizeBusinessName,
} from "@/lib/onboarding/services";

/**
 * Ensure a (client) project is linked to a ClientAccount before services are
 * attached — services are client-owned. No-op if already linked or if there's
 * no client email to key on (INTERNAL projects).
 */
async function ensureProjectLinkedToClient(
  projectId: string,
  businessName: string,
  clientEmail: string | null
): Promise<void> {
  if (!clientEmail) return;
  const p = await prisma.project.findUnique({
    where: { id: projectId },
    select: { clientAccountId: true },
  });
  if (p?.clientAccountId) return;
  const ensured = await ensureClientAccount({ businessName, contactEmail: clientEmail });
  await prisma.project.update({
    where: { id: projectId },
    data: { clientAccountId: ensured.id },
  });
}

// ---------------------------------------------------------------------------
// POST /api/ext/projects — Create-or-update a project (Step 1 of setup workflow)
// Body: { name, description?, ownerId, clientEmail?, memberIds?, departmentIds?, services? }
// `services` is an optional array of ServiceCode strings (e.g. ["SEO",
// "PPC_GOOGLE"]) the n8n automation passes at checkout — drives the in-app
// onboarding wizard. Unknown codes are rejected (400), never silently dropped.
//
// `clientEmail` is the paying client's email. When present (with `name`) it
// makes this call IDEMPOTENT per (client, business): a repeat purchase for the
// SAME business finds the existing project and merges in the newly-bought
// services instead of creating a duplicate. A client buying for a DIFFERENT
// business name gets a separate project — one client can own many projects,
// one per distinct business. Dedup is on the compound key
// `<normEmail>::<normBusinessName>`, never email alone (that would wrongly
// block a client's second business) and never name alone (two real clients can
// share a name). When `clientEmail` is omitted the call falls back to legacy
// create-only behavior (no dedup possible).
//
// Note: Subprojects are created separately (Step 2). Templates are applied
//       per-subproject via /api/ext/projects/[projectId]/apply-template (Step 3).
// ---------------------------------------------------------------------------
export async function POST(request: Request) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() : null;
  const ownerId = typeof body.ownerId === "string" ? body.ownerId : "";
  const clientEmail = normalizeClientEmail(body.clientEmail);
  const memberIds = Array.isArray(body.memberIds)
    ? (body.memberIds as string[]).filter((id) => typeof id === "string")
    : [];
  const departmentIds = Array.isArray(body.departmentIds)
    ? (body.departmentIds as string[]).filter((id) => typeof id === "string")
    : [];

  // --- Validation ---
  if (!name) {
    return NextResponse.json(
      { success: false, error: "Project name is required" },
      { status: 400 }
    );
  }
  if (!ownerId) {
    return NextResponse.json(
      { success: false, error: "ownerId is required" },
      { status: 400 }
    );
  }

  // Optional services — validate up front so a bad code/package fails the call.
  // Entries are either "SEO" or { code, package }; packages are validated
  // against SERVICE_PACKAGES.
  const { valid: serviceCodes, invalid: invalidServices } =
    "services" in body ? parseServiceSelections(await loadCatalog(), body.services) : { valid: [], invalid: [] };
  if (invalidServices.length > 0) {
    return NextResponse.json(
      { success: false, error: `Unknown service/package: ${invalidServices.join(", ")}` },
      { status: 400 }
    );
  }

  // Compound dedup key: <normEmail>::<normBusinessName>. Null when no email
  // (→ no dedup → always create). Same (client, business) collapses; same
  // client + different business name → separate project.
  const clientDedupKey = buildClientDedupKey(clientEmail, name);

  // Project kind: explicit `kind` wins; otherwise infer CLIENT when a client
  // email is present, else INTERNAL (team/personal project — no client, no
  // services).
  const kindRaw = typeof body.kind === "string" ? body.kind.trim().toUpperCase() : "";
  const kind: ProjectKind =
    kindRaw === "INTERNAL"
      ? ProjectKind.INTERNAL
      : kindRaw === "CLIENT"
        ? ProjectKind.CLIENT
        : clientEmail
          ? ProjectKind.CLIENT
          : ProjectKind.INTERNAL;

  try {
    // Verify owner exists and is active
    const owner = await prisma.user.findUnique({
      where: { id: ownerId },
      select: { id: true, isActive: true },
    });
    if (!owner || !owner.isActive) {
      return NextResponse.json(
        { success: false, error: "Owner not found or inactive" },
        { status: 404 }
      );
    }

    // Idempotency: if this (client, business name) already has a project, this
    // is a repeat purchase for the same business — merge the new services onto
    // it rather than spawning a duplicate. Return the SAME projectId with
    // created:false so n8n can tell the two cases apart. A different business
    // name yields a different key, so the same client's other businesses fall
    // through to the create path below.
    if (clientDedupKey) {
      const existing = await prisma.project.findUnique({
        where: { clientDedupKey },
        select: { id: true },
      });
      if (existing) {
        if (serviceCodes.length > 0)
          await ensureProjectLinkedToClient(existing.id, name, clientEmail);
        const added =
          serviceCodes.length > 0
            ? await addProjectServices(existing.id, serviceCodes)
            : 0;
        const rows = await listProjectServiceRows(existing.id);
        return NextResponse.json(
          {
            success: true,
            data: {
              projectId: existing.id,
              created: false,
              servicesAdded: added,
              services: rows.map((r) => r.code),
            },
          },
          { status: 200 }
        );
      }
    }

    // Fallback dedup: a project may pre-exist WITHOUT a dedup key — created via
    // the admin UI (which links clientUsers but never stamps the key) or before
    // dedup existed. Match a keyless project that already has THIS client linked
    // AND the same normalized business name, then ADOPT it: stamp the key (so
    // it's dedup-visible from now on) and merge services, instead of spawning a
    // duplicate. This is what makes reconciliation/backfill merge into legacy
    // projects rather than duplicating them.
    if (clientEmail && clientDedupKey) {
      const keyless = await prisma.project.findMany({
        where: {
          clientDedupKey: null,
          clientUsers: { some: { email: clientEmail } },
        },
        select: { id: true, name: true },
      });
      const wantName = normalizeBusinessName(name);
      const match = keyless.find((p) => normalizeBusinessName(p.name) === wantName);
      if (match) {
        // Stamp the key. If a concurrent writer already claimed it (P2002), fall
        // through to the create/recover path below rather than crashing.
        let adopted = true;
        try {
          await prisma.project.update({
            where: { id: match.id },
            data: { clientEmail, clientDedupKey },
          });
        } catch (e) {
          if (typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002") {
            adopted = false;
          } else {
            throw e;
          }
        }
        if (adopted) {
          if (serviceCodes.length > 0)
            await ensureProjectLinkedToClient(match.id, name, clientEmail);
          const added =
            serviceCodes.length > 0 ? await addProjectServices(match.id, serviceCodes) : 0;
          const rows = await listProjectServiceRows(match.id);
          return NextResponse.json(
            {
              success: true,
              data: {
                projectId: match.id,
                created: false,
                adopted: true,
                servicesAdded: added,
                services: rows.map((r) => r.code),
              },
            },
            { status: 200 }
          );
        }
      }
    }

    // Resolve department members
    let deptMemberIds: string[] = [];
    if (departmentIds.length > 0) {
      const deptUsers = await prisma.user.findMany({
        where: {
          departments: { some: { id: { in: departmentIds } } },
          isActive: true,
        },
        select: { id: true },
      });
      deptMemberIds = deptUsers.map((u) => u.id);
    }

    // Deduplicated member list (always includes owner)
    const allMemberIds = [
      ...new Set([ownerId, ...memberIds, ...deptMemberIds]),
    ];

    // Ensure the client hub exists first (client-first model). CLIENT projects
    // link to a ClientAccount; services live there.
    let clientAccountId: string | null = null;
    if (kind === ProjectKind.CLIENT && clientEmail) {
      const ensured = await ensureClientAccount({
        businessName: name,
        contactEmail: clientEmail,
      });
      clientAccountId = ensured.id;
    }

    // Create the project
    const project = await prisma.project.create({
      data: {
        name,
        description: description || null,
        ownerId,
        kind,
        ...(clientAccountId && { clientAccountId }),
        ...(clientEmail && { clientEmail }),
        ...(clientDedupKey && { clientDedupKey }),
        members: {
          connect: allMemberIds.map((id) => ({ id })),
        },
        ...(departmentIds.length > 0 && {
          departments: {
            connect: departmentIds.map((id) => ({ id })),
          },
        }),
      },
    });

    // Attach purchased services to the client (idempotent) so the onboarding
    // wizard branches. Skipped for INTERNAL projects / no client.
    //
    // Report the REAL inserted count, not the requested count. On a fresh
    // project there are no pre-existing services, so anything less than the full
    // request is a silent drop — surface it as a warning (never a failure, so
    // the onboarding chain still proceeds) instead of masking it as success.
    let servicesAdded = 0;
    let serviceWarning: string | undefined;
    if (serviceCodes.length > 0 && clientAccountId) {
      servicesAdded = await addProjectServices(project.id, serviceCodes);
      if (servicesAdded < serviceCodes.length) {
        serviceWarning = `Requested ${serviceCodes.length} service(s) but only ${servicesAdded} were written. Verify the client's services before onboarding.`;
        console.error(
          "[API] POST /api/ext/projects — service under-write",
          JSON.stringify({
            projectId: project.id,
            clientAccountId,
            requested: serviceCodes.map((s) => `${s.code}:${s.packageKey ?? "(no-tier)"}`),
            inserted: servicesAdded,
          })
        );
      }
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          projectId: project.id,
          created: true,
          servicesAdded,
          services: serviceCodes.map((s) => s.code),
          ...(serviceWarning && { serviceWarning }),
        },
      },
      { status: 201 }
    );
  } catch (err) {
    // Race: two provisioning calls for the same brand-new (client, business)
    // can both pass the existence check, then one loses the unique-index
    // insert (P2002). Recover by treating the loser as the returning-client
    // path — merge services onto the row the winner created.
    if (
      clientDedupKey &&
      typeof err === "object" &&
      err !== null &&
      (err as { code?: string }).code === "P2002"
    ) {
      try {
        const winner = await prisma.project.findUnique({
          where: { clientDedupKey },
          select: { id: true },
        });
        if (winner) {
          if (serviceCodes.length > 0)
            await ensureProjectLinkedToClient(winner.id, name, clientEmail);
          const added =
            serviceCodes.length > 0
              ? await addProjectServices(winner.id, serviceCodes)
              : 0;
          const rows = await listProjectServiceRows(winner.id);
          return NextResponse.json(
            {
              success: true,
              data: {
                projectId: winner.id,
                created: false,
                servicesAdded: added,
                services: rows.map((r) => r.code),
              },
            },
            { status: 200 }
          );
        }
      } catch {
        // fall through to the generic 500 below
      }
    }
    console.error("[API] POST /api/ext/projects error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to create project" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects?q=...&limit=20 — Search projects by name
// ---------------------------------------------------------------------------
export async function GET(request: Request) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim() ?? "";
  const limitParam = parseInt(searchParams.get("limit") ?? "20", 10);
  const limit = Math.max(1, Math.min(isNaN(limitParam) ? 20 : limitParam, 100));

  if (!q) {
    return NextResponse.json(
      { success: false, error: "Search query 'q' is required" },
      { status: 400 }
    );
  }

  try {
    const projects = await prisma.project.findMany({
      where: {
        name: { equals: q, mode: "insensitive" },
      },
      select: {
        id: true,
        name: true,
        description: true,
        status: true,
        ownerId: true,
        owner: { select: { name: true } },
        createdAt: true,
      },
      orderBy: { name: "asc" },
      take: limit,
    });

    const data = projects.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      status: p.status,
      ownerId: p.ownerId,
      ownerName: p.owner.name,
      createdAt: p.createdAt.toISOString(),
    }));

    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error("[API] GET /api/ext/projects error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to search projects" },
      { status: 500 }
    );
  }
}
