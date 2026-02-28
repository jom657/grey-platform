import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

// ---------------------------------------------------------------------------
// POST /api/ext/projects — Create a project (Step 1 of setup workflow)
// Body: { name, description?, ownerId, memberIds?, departmentIds? }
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

    // Create the project
    const project = await prisma.project.create({
      data: {
        name,
        description: description || null,
        ownerId,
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

    return NextResponse.json(
      { success: true, data: { projectId: project.id } },
      { status: 201 }
    );
  } catch (err) {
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
