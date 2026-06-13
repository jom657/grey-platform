import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ id: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/ext/email-templates/[id] — Fetch a single email template with
// the full bodyMarkdown.
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { id } = await params;

  try {
    const template = await prisma.emailTemplate.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        description: true,
        subject: true,
        bodyMarkdown: true,
        enabled: true,
        createdAt: true,
        updatedAt: true,
        createdBy: { select: { id: true, name: true, email: true } },
        _count: { select: { sends: true } },
      },
    });

    if (!template) {
      return NextResponse.json(
        { success: false, error: "Email template not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        id: template.id,
        name: template.name,
        description: template.description,
        subject: template.subject,
        bodyMarkdown: template.bodyMarkdown,
        enabled: template.enabled,
        createdAt: template.createdAt.toISOString(),
        updatedAt: template.updatedAt.toISOString(),
        createdBy: template.createdBy,
        sendCount: template._count.sends,
      },
    });
  } catch (err) {
    console.error("[API] GET /api/ext/email-templates/[id] error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to fetch email template" },
      { status: 500 }
    );
  }
}
