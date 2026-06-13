import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import {
  createEmailTemplateFromPayload,
  EmailTemplateValidationError,
} from "@/lib/email-templates/create";

// ---------------------------------------------------------------------------
// POST /api/ext/email-templates — Create an email template
// Body: { name, subject, bodyMarkdown, createdById, description?, enabled? }
//
// bodyMarkdown supports the following {{variables}} which are substituted at
// send-time per task: task_title, task_description, task_url, client_name,
// client_first_name, agency_name. Unknown tokens are left as-is.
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

  const name = typeof body.name === "string" ? body.name : "";
  const subject = typeof body.subject === "string" ? body.subject : "";
  const bodyMarkdown =
    typeof body.bodyMarkdown === "string" ? body.bodyMarkdown : "";
  const createdById =
    typeof body.createdById === "string" ? body.createdById : "";
  const description =
    typeof body.description === "string" ? body.description : null;
  const enabled = typeof body.enabled === "boolean" ? body.enabled : true;

  if (!createdById) {
    return NextResponse.json(
      { success: false, error: "createdById is required" },
      { status: 400 }
    );
  }

  try {
    const result = await createEmailTemplateFromPayload({
      name,
      subject,
      bodyMarkdown,
      createdById,
      description,
      enabled,
    });
    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (err) {
    if (err instanceof EmailTemplateValidationError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.statusCode }
      );
    }
    console.error("[API] POST /api/ext/email-templates error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to create email template" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// GET /api/ext/email-templates?q=&limit=&enabled=true|false
// Search email templates by name (substring, case-insensitive).
// Defaults to enabled-only; pass ?enabled=false to include disabled ones too.
// ---------------------------------------------------------------------------
export async function GET(request: Request) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim() ?? "";
  const limitParam = parseInt(searchParams.get("limit") ?? "20", 10);
  const limit = Math.max(1, Math.min(isNaN(limitParam) ? 20 : limitParam, 100));
  const enabledParam = searchParams.get("enabled");
  // Default: enabled=only. Set ?enabled=false to include everything.
  const includeDisabled = enabledParam === "false";

  try {
    const templates = await prisma.emailTemplate.findMany({
      where: {
        ...(includeDisabled ? {} : { enabled: true }),
        ...(q ? { name: { contains: q, mode: "insensitive" } } : {}),
      },
      select: {
        id: true,
        name: true,
        description: true,
        subject: true,
        enabled: true,
        createdAt: true,
        updatedAt: true,
        createdBy: { select: { id: true, name: true, email: true } },
        _count: { select: { sends: true } },
      },
      orderBy: { name: "asc" },
      take: limit,
    });

    const data = templates.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      subject: t.subject,
      enabled: t.enabled,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      createdBy: t.createdBy,
      sendCount: t._count.sends,
    }));

    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error("[API] GET /api/ext/email-templates error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to list email templates" },
      { status: 500 }
    );
  }
}
