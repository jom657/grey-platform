import { NextResponse } from "next/server";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import {
  getProjectFormsData,
  setProjectFormAnswers,
  FormWriteError,
} from "@/lib/onboarding/forms";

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

// ---------------------------------------------------------------------------
// PATCH /api/ext/projects/[projectId]/forms
// Import / write onboarding answers from a flat { fieldKey: value } map (under
// `answers`). Each field is routed to its step via the catalog, MERGED into the
// step's existing answers, and the step is marked COMPLETED. Unknown field keys
// reject the whole batch (400) with the offending keys listed. Field keys are
// those returned by GET (read first, map, then write).
// ---------------------------------------------------------------------------
export async function PATCH(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const answers =
    body && typeof body.answers === "object" && body.answers !== null
      ? (body.answers as Record<string, unknown>)
      : null;
  if (!answers) {
    return NextResponse.json(
      { success: false, error: "Provide an 'answers' object mapping field keys to values" },
      { status: 400 },
    );
  }

  try {
    const result = await setProjectFormAnswers(projectId, answers);
    return NextResponse.json({ success: true, data: result });
  } catch (e) {
    if (e instanceof FormWriteError) {
      return NextResponse.json(
        {
          success: false,
          error: e.message,
          ...(e.unknownFields ? { unknownFields: e.unknownFields } : {}),
        },
        { status: e.statusCode },
      );
    }
    console.error("[ext] PATCH forms error:", e);
    return NextResponse.json({ success: false, error: "Failed to write form answers" }, { status: 500 });
  }
}
