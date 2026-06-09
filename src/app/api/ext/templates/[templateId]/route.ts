import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ templateId: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/ext/templates/[templateId] — Fetch a single template with full
// columns + tasks (with subtasks + links).
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { templateId } = await params;

  try {
    const template = await prisma.projectTemplate.findUnique({
      where: { id: templateId },
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
        columns: {
          orderBy: { position: "asc" },
          select: { id: true, name: true, color: true, position: true },
        },
        tasks: {
          orderBy: { position: "asc" },
          include: {
            assignees: { select: { id: true, name: true, email: true } },
            departments: { select: { id: true, name: true } },
            subtasks: {
              orderBy: { position: "asc" },
              include: {
                assignee: { select: { id: true, name: true, email: true } },
                links: {
                  orderBy: { position: "asc" },
                  select: { id: true, url: true, title: true, position: true },
                },
              },
            },
            defaultEmailTemplate: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!template) {
      return NextResponse.json(
        { success: false, error: "Template not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        id: template.id,
        name: template.name,
        description: template.description,
        createdAt: template.createdAt.toISOString(),
        updatedAt: template.updatedAt.toISOString(),
        createdBy: template.createdBy,
        columns: template.columns,
        tasks: template.tasks,
      },
    });
  } catch (err) {
    console.error("[API] GET /api/ext/templates/[templateId] error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to fetch template" },
      { status: 500 }
    );
  }
}
