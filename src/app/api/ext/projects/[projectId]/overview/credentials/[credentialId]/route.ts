import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ projectId: string; credentialId: string }>;
}

async function resolveCred(credentialId: string, projectId: string) {
  const cred = await prisma.overviewCredential.findUnique({
    where: { id: credentialId },
    include: { overview: { select: { projectId: true } } },
  });
  if (!cred || cred.overview.projectId !== projectId) return null;
  return cred;
}

// ---------------------------------------------------------------------------
// PATCH /api/ext/projects/[projectId]/overview/credentials/[credentialId]
// Body: { section?, label?, url?, username?, password?, notes? }
// ---------------------------------------------------------------------------
export async function PATCH(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, credentialId } = await params;

  const cred = await resolveCred(credentialId, projectId);
  if (!cred) {
    return NextResponse.json({ success: false, error: "Credential not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const allowed = ["section", "label", "url", "username", "password", "notes"];
  const data: Record<string, string | null> = {};
  for (const key of allowed) {
    if (key in body) {
      data[key] = typeof body[key] === "string" ? (body[key] as string) : null;
    }
  }

  const updated = await prisma.overviewCredential.update({
    where: { id: credentialId },
    data,
  });

  return NextResponse.json({ success: true, data: updated });
}

// ---------------------------------------------------------------------------
// DELETE /api/ext/projects/[projectId]/overview/credentials/[credentialId]
// ---------------------------------------------------------------------------
export async function DELETE(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, credentialId } = await params;

  const cred = await resolveCred(credentialId, projectId);
  if (!cred) {
    return NextResponse.json({ success: false, error: "Credential not found" }, { status: 404 });
  }

  await prisma.overviewCredential.delete({ where: { id: credentialId } });

  return NextResponse.json({ success: true, data: { deleted: credentialId } });
}
