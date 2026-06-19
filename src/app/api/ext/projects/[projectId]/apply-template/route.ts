import { NextResponse } from "next/server";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import {
  applyTemplateToSubproject,
  SubprojectValidationError,
} from "@/lib/subprojects/create";

// ---------------------------------------------------------------------------
// POST /api/ext/projects/[projectId]/apply-template
// Body: { templateId: string, subprojectId: string }
// Applies a template to a specific subproject (Step 3 of setup workflow).
// ---------------------------------------------------------------------------
export async function POST(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> }
) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const templateId =
    typeof body.templateId === "string" ? body.templateId : "";
  const subprojectId =
    typeof body.subprojectId === "string" ? body.subprojectId : "";

  if (!templateId) {
    return NextResponse.json(
      { success: false, error: "templateId is required" },
      { status: 400 }
    );
  }
  if (!subprojectId) {
    return NextResponse.json(
      { success: false, error: "subprojectId is required" },
      { status: 400 }
    );
  }

  try {
    const data = await applyTemplateToSubproject({
      projectId,
      subprojectId,
      templateId,
    });
    return NextResponse.json({ success: true, data });
  } catch (err) {
    if (err instanceof SubprojectValidationError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.statusCode }
      );
    }
    console.error("[API] POST apply-template error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to apply template" },
      { status: 500 }
    );
  }
}
