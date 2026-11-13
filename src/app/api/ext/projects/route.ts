import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import { provisionProject, ProvisionError } from "@/lib/projects/provision";

// ---------------------------------------------------------------------------
// POST /api/ext/projects — Create-or-update a project (Step 1 of setup workflow)
// Body: { name, ownerId, agencyId, description?, clientEmail?, contactName?,
//         memberIds?, departmentIds?, services?, kind? }
//
// A client project MUST name its agency (`agencyId`; Magnet's own clients use
// "agency_magnet"). Without it the call is refused (400): nothing defaults to
// Magnet, so a white-label client can't land under us by omission. Internal
// projects (kind "INTERNAL", or no email and no agency) need no agency.
//
// `clientEmail` + `name` make the call idempotent per (client, business): a
// repeat purchase for the same business merges new services into the existing
// project (200, created:false). A match whose client is under another agency is
// refused (409). The logic lives in src/lib/projects/provision.ts, shared with
// the MCP `create_client_project` tool.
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
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

  try {
    const result = await provisionProject({
      name: str(body.name) ?? "",
      ownerId: str(body.ownerId) ?? "",
      description: str(body.description),
      clientEmail: body.clientEmail,
      contactName: str(body.contactName),
      memberIds: ids(body.memberIds),
      departmentIds: ids(body.departmentIds),
      services: "services" in body ? body.services : undefined,
      kind: str(body.kind),
      agencyId: str(body.agencyId),
    });
    return NextResponse.json({ success: true, data: result.data }, { status: result.status });
  } catch (err) {
    if (err instanceof ProvisionError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    console.error("[API] POST /api/ext/projects error:", err);
    return NextResponse.json({ success: false, error: "Failed to create project" }, { status: 500 });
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
