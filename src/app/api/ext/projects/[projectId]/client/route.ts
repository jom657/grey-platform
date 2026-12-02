import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import { normalizeClientEmail } from "@/lib/onboarding/services";
import {
  assignClientToProject,
  ClientAssignValidationError,
} from "@/lib/onboarding/assign-client";
import { sendClientWelcomeEmail } from "@/lib/onboarding/client-invite-email";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

// Shape returned by GET / DELETE so n8n always gets the same client view.
async function clientView(projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      clientEmail: true,
      clientUsers: {
        where: { role: "CLIENT" },
        select: { id: true, email: true, name: true, isActive: true },
      },
    },
  });
  if (!project) return null;
  return {
    clientEmail: project.clientEmail,
    clientUsers: project.clientUsers,
  };
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/client
// Returns the project's assigned client email + linked CLIENT user account(s).
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;
  const view = await clientView(projectId);
  if (!view) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }
  return NextResponse.json({ success: true, data: view });
}

// ---------------------------------------------------------------------------
// PUT /api/ext/projects/[projectId]/client
// Assign a client to this project by email. Body: { clientEmail, name? }.
//
// This is the linkage n8n calls right after POST /api/ext/projects: it stamps
// the project's `clientEmail` tag + compound `clientDedupKey` and
// finds-or-creates the CLIENT user account, connecting it to `clientUsers` so
// the client sees the project in their portal. Idempotent re-link. One client
// can own MANY projects, but each must be a distinct business name.
//
// Core logic lives in `assignClientToProject` (src/lib/onboarding/assign-client.ts)
// so the REST route and the MCP `assign_project_client` tool can't drift.
//
// Conflicts (409): this client already has a different project with the same
// business name (data.projectId points at it); or the email belongs to a
// non-CLIENT (team) account.
// ---------------------------------------------------------------------------
export async function PUT(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const result = await assignClientToProject({
      projectId,
      clientEmail: typeof body.clientEmail === "string" ? body.clientEmail : "",
      name: typeof body.name === "string" ? body.name : null,
    });

    // Optional: send the branded magic-link welcome email (same one the admin
    // "Invite client" button sends). Non-fatal — the account + link are already
    // committed, so a bounce never fails the call. Silent no-op when Gmail OAuth
    // env vars are unset. Returns emailSent so n8n can branch on it.
    // Accept a real boolean or the string "true" — automation tools (n8n's
    // "fields below" body mode, etc.) often send the value as a string.
    let emailSent = false;
    if (body.notify === true || body.notify === "true") {
      try {
        const project = await prisma.project.findUnique({
          where: { id: projectId },
          select: { name: true },
        });
        const clientName =
          result.clientUsers.find((u) => u.id === result.clientUserId)?.name ?? null;
        await sendClientWelcomeEmail({
          email: result.clientEmail,
          name: clientName,
          projectNames: project ? [project.name] : [],
          context: { projectId },
        });
        emailSent = true;
      } catch (err) {
        console.error("[API] client invite email failed:", err);
      }
    }

    return NextResponse.json({ success: true, data: { ...result, emailSent } });
  } catch (e) {
    if (e instanceof ClientAssignValidationError) {
      return NextResponse.json(
        {
          success: false,
          error: e.message,
          ...(e.conflictProjectId ? { data: { projectId: e.conflictProjectId } } : {}),
        },
        { status: e.statusCode }
      );
    }
    console.error("[API] PUT /api/ext/projects/[projectId]/client error:", e);
    return NextResponse.json(
      { success: false, error: "Failed to assign client" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// DELETE /api/ext/projects/[projectId]/client?email=...
// Unassign a client from this project. Disconnects the CLIENT user from
// `clientUsers` and clears the `clientEmail` tag + `clientDedupKey` when the
// removed client was this project's client. The user account itself is never
// deleted.
// ---------------------------------------------------------------------------
export async function DELETE(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;
  const { searchParams } = new URL(request.url);
  const clientEmail = normalizeClientEmail(searchParams.get("email"));
  if (!clientEmail) {
    return NextResponse.json(
      { success: false, error: "email query param is required" },
      { status: 400 }
    );
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, clientEmail: true },
  });
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }

  const user = await prisma.user.findUnique({
    where: { email: clientEmail },
    select: { id: true },
  });

  const ownedByThisClient = project.clientEmail === clientEmail;
  await prisma.project.update({
    where: { id: projectId },
    data: {
      ...(user ? { clientUsers: { disconnect: { id: user.id } } } : {}),
      ...(ownedByThisClient ? { clientEmail: null, clientDedupKey: null } : {}),
    },
  });

  const view = await clientView(projectId);
  return NextResponse.json({ success: true, data: view });
}
