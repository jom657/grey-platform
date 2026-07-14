import { NextResponse } from "next/server";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import { getProjectFormsData } from "@/lib/onboarding/forms";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/forms
// Returns all of the project's onboarding form answers — every step's fields +
// submitted answers + per-step status — grouped by origin: the shared "General"
// basics (business / goals / brand) first, then one group per purchased service
// (SEO / WEB / ADS). Superset of the in-app Forms tab (which hides General).
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  const data = await getProjectFormsData(projectId);
  if (!data) {
    return NextResponse.json(
      { success: false, error: "Project not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({ success: true, data });
}
